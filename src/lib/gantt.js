import {
  matchesProjectPeriod,
  sourceRefsSupportRange,
} from "./source-date-evidence.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function isoDate(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

export function runtimeToday(now = new Date()) {
  return isoDate(now);
}

function utcDate(value) {
  const normalised = isoDate(value);
  return normalised ? new Date(`${normalised}T00:00:00.000Z`) : null;
}

export function addDays(value, days) {
  const date = utcDate(value);
  if (!date) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
}

export function daysBetween(start, end) {
  const from = utcDate(start);
  const to = utcDate(end);
  if (!from || !to) return 0;
  return Math.round((to.getTime() - from.getTime()) / DAY_MS);
}

export function getTimelineWindow(project, today = runtimeToday()) {
  const projectStart = isoDate(project?.startDate) || today;
  const projectEnd = isoDate(project?.dueDate) || addDays(today, 56);
  let start = today;
  let end = projectEnd;

  if (daysBetween(start, end) < 28) start = addDays(end, -28);
  if (daysBetween(start, end) > 84) end = addDays(start, 56);
  if (daysBetween(projectStart, end) < 0) start = projectStart;

  return { start, end };
}

export function isDateWithinWindow(value, start, end) {
  const date = isoDate(value);
  return Boolean(
    date &&
    isoDate(start) &&
    isoDate(end) &&
    daysBetween(start, date) >= 0 &&
    daysBetween(date, end) >= 0,
  );
}

export function buildTimelineTicks(start, end) {
  const span = Math.max(1, daysBetween(start, end));
  const interval = span > 180 ? 30 : span > 100 ? 14 : 7;
  const ticks = [];
  for (let offset = 0; offset <= span; offset += interval) {
    const value = addDays(start, offset);
    ticks.push({
      value,
      label: new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
        .format(utcDate(value))
        .replace("Sept", "Sep"),
      left: (offset / span) * 100,
    });
  }
  if (ticks.at(-1)?.value !== end) {
    ticks.push({
      value: end,
      label: new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
        .format(utcDate(end))
        .replace("Sept", "Sep"),
      left: 100,
    });
  }
  return ticks;
}

export function positionPlanItem(item, start, end) {
  if (!hasPlanDates(item)) return null;
  const span = Math.max(1, daysBetween(start, end));
  const rawStart = daysBetween(start, item.startDate);
  const rawEnd = daysBetween(start, item.endDate || item.startDate);
  const visibleStart = Math.max(0, Math.min(span, rawStart));
  const visibleEnd = Math.max(visibleStart, Math.min(span, rawEnd));
  const milestone = item.kind === "Milestone";
  return {
    left: (visibleStart / span) * 100,
    width: milestone
      ? 0
      : Math.max(2.5, ((visibleEnd - visibleStart + 1) / span) * 100),
    milestone,
    clippedStart: rawStart < 0,
    clippedEnd: rawEnd > span,
  };
}

export function hasPlanDates(item) {
  return Boolean(
    isoDate(item?.startDate) && isoDate(item?.endDate || item?.startDate),
  );
}

const evidenceByBasis = {
  EXACT: {
    label: "Contract date",
    tone: "contractual",
    trustworthy: true,
    requiresConfirmation: false,
  },
  PROJECT_PERIOD_DERIVED: {
    label: "Derived from project period",
    tone: "derived",
    trustworthy: true,
    requiresConfirmation: true,
  },
  SOURCE_RELATIVE: {
    label: "Derived from contract rule",
    tone: "derived",
    trustworthy: true,
    requiresConfirmation: true,
  },
  USER_CONFIRMED: {
    label: "Human confirmed",
    tone: "confirmed",
    trustworthy: true,
    requiresConfirmation: false,
  },
  USER_SET: {
    label: "Human confirmed",
    tone: "confirmed",
    trustworthy: true,
    requiresConfirmation: false,
  },
};

export function planDateEvidence(item = {}, project = {}) {
  const startDate = isoDate(item.startDate);
  const endDate = isoDate(item.endDate || item.startDate);
  if (!startDate || !endDate)
    return {
      basis: item.dateBasis || "UNSCHEDULED",
      label: "Dates needed",
      tone: "unscheduled",
      trustworthy: false,
      requiresConfirmation: true,
    };

  if (
    ["USER_CONFIRMED", "USER_SET"].includes(item.dateBasis) ||
    (item.reviewStatus === "CONFIRMED" && item.reviewedBy)
  ) {
    const basis = item.dateBasis === "USER_SET" ? "USER_SET" : "USER_CONFIRMED";
    return { basis, ...evidenceByBasis[basis] };
  }

  if (item.dateBasis === "EXACT") {
    if (sourceRefsSupportRange(item.sourceRefs || [], startDate, endDate))
      return { basis: "EXACT", ...evidenceByBasis.EXACT };
    if (
      matchesProjectPeriod(startDate, endDate, {
        startDate: isoDate(project.startDate),
        dueDate: isoDate(project.dueDate || project.endDate),
      })
    )
      return {
        basis: "PROJECT_PERIOD_DERIVED",
        ...evidenceByBasis.PROJECT_PERIOD_DERIVED,
      };
    return {
      basis: "UNSUPPORTED",
      label: "Date evidence missing",
      tone: "unsupported",
      trustworthy: false,
      requiresConfirmation: true,
    };
  }

  if (evidenceByBasis[item.dateBasis])
    return { basis: item.dateBasis, ...evidenceByBasis[item.dateBasis] };

  if (["ESTIMATED", "PROPOSED_WINDOW"].includes(item.dateBasis))
    return {
      basis: "PLANNING_ASSUMPTION",
      label: "Planning assumption",
      tone: "derived",
      trustworthy: true,
      requiresConfirmation: true,
    };

  return {
    basis: "UNSUPPORTED",
    label: "Date evidence missing",
    tone: "unsupported",
    trustworthy: false,
    requiresConfirmation: true,
  };
}

export function getPlanEvidenceStats(items = [], project = {}) {
  const stats = {
    contractual: 0,
    derived: 0,
    confirmed: 0,
    unscheduled: 0,
    sourceBackedDependencies: 0,
    humanConfirmedDependencies: 0,
  };
  for (const item of items) {
    const evidence = planDateEvidence(item, project);
    if (evidence.basis === "EXACT") stats.contractual += 1;
    else if (
      [
        "PROJECT_PERIOD_DERIVED",
        "SOURCE_RELATIVE",
        "PLANNING_ASSUMPTION",
      ].includes(evidence.basis)
    )
      stats.derived += 1;
    else if (["USER_CONFIRMED", "USER_SET"].includes(evidence.basis))
      stats.confirmed += 1;
    else stats.unscheduled += 1;

    const dependencyCount = item.dependencyIds?.length || 0;
    if (["SOURCE_STATED", "CONTRACTUAL"].includes(item.dependencyBasis))
      stats.sourceBackedDependencies += dependencyCount;
    if (["HUMAN_CONFIRMED", "USER_CONFIRMED"].includes(item.dependencyBasis))
      stats.humanConfirmedDependencies += dependencyCount;
  }
  return stats;
}

export function getPlanStats(items = []) {
  const dependencies = items.reduce(
    (total, item) => total + (item.dependencyIds?.length || 0),
    0,
  );
  const completed = items.filter(
    (item) => item.status === "Complete" || Number(item.progress) === 100,
  ).length;
  const attention = items.filter((item) =>
    ["At risk", "Blocked"].includes(item.status),
  ).length;
  const milestones = items.filter((item) => item.kind === "Milestone").length;
  return { dependencies, completed, attention, milestones };
}

export function scheduleHealthLabel(items = [], baseline = null) {
  const stats = getPlanStats(items);
  if (stats.attention)
    return {
      label: `${stats.attention} schedule item${stats.attention === 1 ? "" : "s"} need attention`,
      tone: "warning",
    };
  const started = items.some(
    (item) =>
      Number(item.progress || 0) > 0 ||
      ["In progress", "Complete"].includes(item.status),
  );
  if (!started)
    return {
      label: baseline
        ? "Baseline ready; delivery not started"
        : "Schedule not started",
      tone: "neutral",
    };
  return { label: "Schedule healthy", tone: "positive" };
}

export function planItemTone(item) {
  if (item.status === "Blocked") return "coral";
  if (item.status === "At risk") return "amber";
  if (item.status === "Complete") return "teal";
  if (item.kind === "Workstream")
    return Number(item.progress) >= 70 ? "teal" : "purple";
  return "blue";
}
