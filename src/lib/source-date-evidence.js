const monthNames = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isoParts(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return {
    year: match[1],
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

export function excerptSupportsDate(excerpt, value) {
  const parts = isoParts(value);
  if (!parts || !excerpt) return false;
  const text = String(excerpt);
  const day = String(parts.day);
  const paddedDay = day.padStart(2, "0");
  const month = String(parts.month);
  const paddedMonth = month.padStart(2, "0");
  const monthName = monthNames[parts.month - 1];
  const shortMonth = monthName.slice(0, 3);
  const ordinal = "(?:st|nd|rd|th)?";
  const separators = "[\\s./-]+";
  const patterns = [
    escapeRegExp(value),
    `${paddedDay}${separators}${paddedMonth}${separators}${parts.year}`,
    `${day}${separators}${month}${separators}${parts.year}`,
    `${day}${ordinal}\\s+(?:${monthName}|${shortMonth})\\s+${parts.year}`,
    `(?:${monthName}|${shortMonth})\\s+${day}${ordinal}(?:,)?\\s+${parts.year}`,
  ];
  return patterns.some((pattern) =>
    new RegExp(`\\b${pattern}\\b`, "i").test(text),
  );
}

export function sourceRefsSupportDate(sourceRefs = [], value) {
  return sourceRefs.some((reference) =>
    excerptSupportsDate(reference?.excerpt, value),
  );
}

export function sourceRefsSupportRange(sourceRefs = [], startDate, endDate) {
  if (!startDate || !endDate) return false;
  if (startDate === endDate)
    return sourceRefsSupportDate(sourceRefs, startDate);
  return (
    sourceRefsSupportDate(sourceRefs, startDate) &&
    sourceRefsSupportDate(sourceRefs, endDate)
  );
}

export function matchesProjectPeriod(startDate, endDate, project = {}) {
  const projectStart = String(
    project.startDate?.value ?? project.startDate ?? "",
  ).slice(0, 10);
  const projectEnd = String(
    project.endDate?.value ?? project.endDate ?? project.dueDate ?? "",
  ).slice(0, 10);
  return Boolean(
    startDate &&
    endDate &&
    projectStart &&
    projectEnd &&
    startDate === projectStart &&
    endDate === projectEnd,
  );
}
