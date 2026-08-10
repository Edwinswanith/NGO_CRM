import { createHash } from "node:crypto";

export const CONTRACT_SOURCE_PARSER_VERSION = "contract-source-v3";

const routeKeywords = Object.freeze({
  project: [
    "application",
    "project period",
    "funding period",
    "project name",
    "project title",
    "start date",
    "end date",
    "begin delivery",
    "commencement",
    "completion date",
    "completed by",
    "agreement",
    "award",
    "organisation",
    "funder",
    "geography",
    "key person responsible",
    "project manager",
    "reporting to",
    "overall responsibility",
  ],
  delivery: [
    "shall",
    "must",
    "deliver",
    "deliverable",
    "obligation",
    "output",
    "target",
    "participant",
    "workshop",
    "event",
  ],
  schedule: [
    "schedule",
    "gantt",
    "milestone",
    "timeline",
    "deadline",
    "due date",
    "dependency",
    "start date",
    "end date",
  ],
  finance: [
    "budget",
    "grant value",
    "contract value",
    "funding",
    "match funding",
    "currency",
    "expenditure",
    "cost",
    "gbp",
    "£",
  ],
  reporting: [
    "report",
    "indicator",
    "evidence",
    "audit",
    "compliance",
    "publicity",
    "retention",
    "monitoring",
    "evaluation",
  ],
});

const calendarDatePattern =
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\b/i;
const projectTimingPattern =
  /\b(?:projects?|programmes?|delivery|funding|contract|agreement|award)\b[\s\S]{0,140}\b(?:start|begin|commenc|complete|completed|completion|end|finish|period|from|until|through|by)\b|\b(?:start|begin|commenc|complete|completed|completion|end|finish|period|from|until|through|by)\b[\s\S]{0,140}\b(?:projects?|programmes?|delivery|funding|contract|agreement|award)\b/i;
const namedRolePattern =
  /\b(?:key person responsible|project lead|project manager|reporting to|reports to|overall responsibility|management team|governed by the board)\b/i;
const staffingRolePattern =
  /\b(?:list the posts?\s*\/\s*roles?|key responsibilities|proposed fte|fte\*? in post|innovation adviser\s*1\s*\/\s*project manager)\b/i;

function hash(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function sourceUnit({
  importId,
  asset,
  locatorType,
  locator,
  text,
  sequence,
  reviewRequired = false,
}) {
  const normalizedText = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  const identity = `${importId}:${asset._id}:${locatorType}:${JSON.stringify(locator)}`;
  return {
    _id: `source-${hash(identity).slice(0, 32)}`,
    importId,
    assetId: asset._id,
    assetName: asset.name,
    mimeType: asset.mimeType,
    locatorType,
    page: locator.page ?? null,
    paragraph: locator.paragraph ?? null,
    table: locator.table ?? null,
    section: locator.section ?? null,
    range: locator.range ?? null,
    sheet: locator.sheet ?? null,
    sequence,
    text: normalizedText,
    textHash: hash(normalizedText),
    charCount: normalizedText.length,
    quality: normalizedText && !reviewRequired ? "READABLE" : "REVIEW_REQUIRED",
    assignments: [],
    parserVersion: CONTRACT_SOURCE_PARSER_VERSION,
  };
}

function unitsForParsedDocument(importId, document, asset) {
  const units = [];
  let sequence = 0;
  for (const page of document.pages || []) {
    units.push(
      sourceUnit({
        importId,
        asset,
        locatorType: "pdf_page",
        locator: { page: page.page },
        text: page.text,
        sequence: sequence++,
        reviewRequired: page.textTruncated,
      }),
    );
  }
  for (const block of document.blocks || []) {
    units.push(
      sourceUnit({
        importId,
        asset,
        locatorType: block.locatorType || "paragraph",
        locator: {
          paragraph: block.paragraph,
          section: block.section,
        },
        text: block.text,
        sequence: sequence++,
      }),
    );
  }
  for (const table of document.tables || []) {
    units.push(
      sourceUnit({
        importId,
        asset,
        locatorType: "table",
        locator: { table: table.table, section: table.section },
        text: table.text,
        sequence: sequence++,
      }),
    );
  }
  for (const sheet of document.sheets || []) {
    const rows = sheet.rows || [];
    for (
      let index = 0;
      index < Math.max(1, Math.ceil(rows.length / 100));
      index += 1
    ) {
      const chunk = rows.slice(index * 100, index * 100 + 100);
      const firstRow = chunk[0]?.row;
      const lastRow = chunk.at(-1)?.row;
      const range =
        chunk.length && firstRow != null && lastRow != null
          ? `${sheet.sheet}!${firstRow}:${lastRow}`
          : sheet.range;
      units.push(
        sourceUnit({
          importId,
          asset,
          locatorType: "xlsx_range",
          locator: { sheet: sheet.sheet, range },
          text: chunk
            .map((row) => `${row.row}: ${JSON.stringify(row.values)}`)
            .join("\n"),
          sequence: sequence++,
          reviewRequired: sheet.truncated,
        }),
      );
    }
  }
  if (!units.length) {
    units.push(
      sourceUnit({
        importId,
        asset,
        locatorType: "document",
        locator: { section: "Unreadable document" },
        text: "",
        sequence: 0,
      }),
    );
  }
  return units;
}

export function buildSourceManifest(importId, parsedDocuments, assets) {
  const parsedByAsset = new Map(
    parsedDocuments.map((document) => [document.assetId, document]),
  );
  const units = assets.flatMap((asset) =>
    unitsForParsedDocument(
      importId,
      parsedByAsset.get(asset._id) || { assetId: asset._id },
      asset,
    ),
  );
  const representedAssets = new Set(units.map((unit) => unit.assetId));
  const assetAccounting = assets.map((asset) => {
    const document = parsedByAsset.get(asset._id);
    const accounting = document?.sourceAccounting || { complete: true };
    return {
      assetId: asset._id,
      assetName: asset.name,
      represented: representedAssets.has(asset._id),
      complete: Boolean(document && accounting.complete !== false),
      ...accounting,
    };
  });
  const unreadableUnitCount = units.filter(
    (unit) => unit.quality !== "READABLE",
  ).length;
  return {
    manifest: {
      _id: `manifest-${hash(importId).slice(0, 24)}`,
      importId,
      parserVersion: CONTRACT_SOURCE_PARSER_VERSION,
      assetCount: assets.length,
      unitCount: units.length,
      readableUnitCount: units.length - unreadableUnitCount,
      unreadableUnitCount,
      processedUnitCount: 0,
      complete:
        assets.length > 0 &&
        assetAccounting.every((item) => item.represented && item.complete),
      assetAccounting,
      createdAt: new Date(),
    },
    units,
  };
}

export function routeSourceUnits(units) {
  const tablesByAsset = new Map();
  for (const unit of units) {
    if (unit.locatorType !== "table") continue;
    const list = tablesByAsset.get(unit.assetId) || [];
    list.push(unit);
    tablesByAsset.set(unit.assetId, list);
  }
  const leadingUnitIds = new Set();
  const leadingCounts = new Map();
  for (const unit of units) {
    const count = leadingCounts.get(unit.assetId) || 0;
    if (count >= 8) continue;
    leadingUnitIds.add(`${unit.assetId}:${unit._id}`);
    leadingCounts.set(unit.assetId, count + 1);
  }

  return units.map((unit) => {
    const haystack =
      `${unit.assetName || ""}\n${unit.section || ""}\n${unit.text || ""}`.toLowerCase();
    const duplicateTable =
      unit.locatorType === "paragraph" && String(unit.text || "").length >= 24
        ? (tablesByAsset.get(unit.assetId) || []).find((table) =>
            String(table.text || "")
              .toLowerCase()
              .includes(String(unit.text || "").toLowerCase()),
          )
        : null;
    if (duplicateTable)
      return {
        ...unit,
        assignments: ["duplicate"],
        duplicateOf: duplicateTable._id,
      };

    let assignments = Object.entries(routeKeywords)
      .filter(([, keywords]) =>
        keywords.some((keyword) => haystack.includes(keyword)),
      )
      .map(([route]) => route);
    const hasProjectTiming =
      calendarDatePattern.test(haystack) && projectTimingPattern.test(haystack);
    if (
      hasProjectTiming ||
      namedRolePattern.test(haystack) ||
      leadingUnitIds.has(`${unit.assetId}:${unit._id}`)
    )
      assignments.push("project");
    if (hasProjectTiming) assignments.push("schedule");
    if (unit.locatorType === "table" && staffingRolePattern.test(haystack)) {
      assignments = assignments.filter(
        (assignment) =>
          !["delivery", "reporting", "schedule"].includes(assignment),
      );
      assignments.push("project");
    }
    if (unit.locatorType === "xlsx_range" && !assignments.includes("finance"))
      assignments.push("finance");
    if (!assignments.length) assignments.push("reporting");
    return {
      ...unit,
      assignments: [...new Set(assignments)],
      contextType:
        unit.locatorType === "table" && staffingRolePattern.test(haystack)
          ? "STAFFING_ROLES"
          : hasProjectTiming
            ? "PROJECT_TIMING"
            : "GENERAL",
    };
  });
}

export function batchSourceUnits(units, maxCharacters = 250_000) {
  const batches = [];
  let current = [];
  let currentCharacters = 0;
  for (const unit of units) {
    const nextCharacters = Math.max(
      1,
      unit.charCount || unit.text?.length || 0,
    );
    if (current.length && currentCharacters + nextCharacters > maxCharacters) {
      batches.push({
        id: `batch-${batches.length + 1}`,
        units: current,
        charCount: currentCharacters,
      });
      current = [];
      currentCharacters = 0;
    }
    current.push(unit);
    currentCharacters += nextCharacters;
  }
  if (current.length)
    batches.push({
      id: `batch-${batches.length + 1}`,
      units: current,
      charCount: currentCharacters,
    });
  return batches;
}

export function sourceUnitsAsPrompt(units) {
  return units
    .map(
      (unit) =>
        `[sourceUnitId=${unit._id}; assetId=${unit.assetId}; locator=${unit.locatorType}; context=${unit.contextType || "GENERAL"}; page=${unit.page ?? ""}; section=${unit.section ?? ""}; range=${unit.range ?? ""}]\n${unit.text}`,
    )
    .join("\n\n");
}
