const DAY_MS = 24 * 60 * 60 * 1000;

export const DEMO_TODAY = "2026-08-03";

export function isoDate(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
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

export function getTimelineWindow(project, today = DEMO_TODAY) {
  const projectStart = isoDate(project?.startDate) || today;
  const projectEnd = isoDate(project?.dueDate) || addDays(today, 56);
  let start = today;
  let end = projectEnd;

  if (daysBetween(start, end) < 28) start = addDays(end, -28);
  if (daysBetween(start, end) > 84) end = addDays(start, 56);
  if (daysBetween(projectStart, end) < 0) start = projectStart;

  return { start, end };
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
  return Boolean(isoDate(item?.startDate) && isoDate(item?.endDate || item?.startDate));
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

export function planItemTone(item) {
  if (item.status === "Blocked") return "coral";
  if (item.status === "At risk") return "amber";
  if (item.status === "Complete") return "teal";
  if (item.kind === "Workstream")
    return Number(item.progress) >= 70 ? "teal" : "purple";
  return "blue";
}
