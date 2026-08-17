const dayMs = 86_400_000;

function dateOnly(value) {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.valueOf()))
    throw new Error("Invalid project plan date");
  return new Date(
    Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate(),
    ),
  );
}

function addDays(value, days) {
  const date = dateOnly(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function durationDays(item) {
  return Math.max(
    1,
    Math.round((dateOnly(item.endDate) - dateOnly(item.startDate)) / dayMs) + 1,
  );
}

export function calculateCriticalPath(items = []) {
  const byId = new Map(items.map((item) => [item.id || item._id, item]));
  const memo = new Map();
  const visiting = new Set();
  function bestPath(id) {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id))
      throw new Error("Project dependencies contain a cycle");
    const item = byId.get(id);
    if (!item) return { duration: 0, path: [] };
    visiting.add(id);
    const candidates = (item.dependencyIds || []).map(bestPath);
    const best = candidates.sort((a, b) => b.duration - a.duration)[0] || {
      duration: 0,
      path: [],
    };
    visiting.delete(id);
    const result = {
      duration: best.duration + durationDays(item),
      path: [...best.path, id],
    };
    memo.set(id, result);
    return result;
  }
  return (
    items
      .map((item) => bestPath(item.id || item._id))
      .sort((a, b) => b.duration - a.duration)[0]?.path || []
  );
}

export function getCriticalPathProjection(items = [], baseline = null) {
  if (!baseline) return { status: "NOT_BASELINED", ids: [] };
  const ids = new Set(items.map((item) => item.id || item._id).filter(Boolean));
  const complete =
    items.length > 0 &&
    items.every(
      (item) =>
        (item.id || item._id) &&
        item.startDate &&
        item.endDate &&
        !Number.isNaN(new Date(item.startDate).valueOf()) &&
        !Number.isNaN(new Date(item.endDate).valueOf()) &&
        (item.dependencyIds || []).every((dependencyId) =>
          ids.has(dependencyId),
        ),
    );
  if (!complete) return { status: "INCOMPLETE_SCHEDULE", ids: [] };
  return { status: "CALCULATED", ids: calculateCriticalPath(items) };
}

export function normalizePlanOwnership(item, project = {}) {
  const legacyManagerFallback =
    item?.contractId &&
    !item.ownerAssignmentBasis &&
    item.ownerId &&
    item.ownerId === project.managerId;
  if (!legacyManagerFallback) return item;
  return {
    ...item,
    ownerId: null,
    ownerAssignmentBasis: "LEGACY_AUTO_REMOVED",
  };
}

export function buildReschedulePreview(items = [], request) {
  const original = items.find(
    (item) => (item.id || item._id) === request.itemId,
  );
  if (!original) throw new Error("Plan item not found");
  const delta = Math.round(
    (dateOnly(request.startDate) - dateOnly(original.startDate)) / dayMs,
  );
  const dependants = new Map();
  for (const item of items) {
    for (const dependencyId of item.dependencyIds || []) {
      const children = dependants.get(dependencyId) || [];
      children.push(item.id || item._id);
      dependants.set(dependencyId, children);
    }
  }
  const affected = new Set([request.itemId]);
  if (request.shiftDependants) {
    const queue = [request.itemId];
    while (queue.length) {
      for (const child of dependants.get(queue.shift()) || []) {
        if (affected.has(child)) continue;
        affected.add(child);
        queue.push(child);
      }
    }
  }
  const changes = items
    .filter((item) => affected.has(item.id || item._id))
    .map((item) => {
      const id = item.id || item._id;
      const startDate =
        id === request.itemId
          ? request.startDate
          : addDays(item.startDate, delta);
      const endDate =
        id === request.itemId ? request.endDate : addDays(item.endDate, delta);
      return {
        id,
        from: { startDate: item.startDate, endDate: item.endDate },
        to: { startDate, endDate },
      };
    });
  return {
    itemId: request.itemId,
    deltaDays: delta,
    shiftDependants: Boolean(request.shiftDependants),
    changes,
  };
}

export function evaluateEventCompletion(event, attendance = {}, assets = []) {
  const blockers = [];
  if (!event.ownerId) blockers.push("Assign an event owner");
  if (!event.startDate) blockers.push("Record the event date");
  if (!event.venue) blockers.push("Record the venue or online location");
  if (attendance.attended === null || attendance.attended === undefined)
    blockers.push("Record the confirmed attendance total");
  for (const requirement of event.evidenceRequirements || []) {
    const expectedType = /attendance|register/i.test(requirement)
      ? "EVENT_ATTENDANCE"
      : /photo|image/i.test(requirement)
        ? "EVENT_PHOTO"
        : /feedback|survey|evaluation/i.test(requirement)
          ? "EVENT_FEEDBACK"
          : requirement;
    if (
      !assets.some(
        (asset) => asset.type === expectedType && asset.status === "Verified",
      )
    )
      blockers.push(`Upload and verify ${requirement} evidence`);
  }
  return {
    ready: blockers.length === 0,
    blockers,
    nextStatus: blockers.length ? "EVIDENCE_PENDING" : "VERIFIED_COMPLETE",
  };
}
