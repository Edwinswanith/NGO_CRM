import { createHash } from "node:crypto";

export const CONTRACT_SOURCE_PARSER_VERSION = "contract-source-v4";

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
  planning: [
    "delivery model",
    "delivery plan",
    "implementation plan",
    "mobilisation",
    "mobilization",
    "engagement plan",
    "recruitment",
    "onboarding",
    "enrolment",
    "diagnostic",
    "business support",
    "mentoring",
    "peer network",
    "training",
    "webinar",
    "accelerator",
    "cohort",
    "grant process",
    "grant application",
    "referral",
    "risk register",
    "performance review",
    "corrective action",
    "crm",
    "evidence collection",
    "delivery partner",
    "workstream",
    "project closure",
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

function explicitLotScope(text) {
  const opening = String(text || "").slice(0, 600);
  const match = opening.match(
    /(?:^|\n)(?:\d+:\s*\[\s*["']?)?(?:part\s+\d+\s*)?(?:section\s+\d+\s*)?(?:for\s+)?lot\s*([1-9]\d*)\b/i,
  );
  return match ? `LOT_${Number(match[1])}` : null;
}

function lotScopeByUnit(units) {
  const result = new Map();
  const byAsset = new Map();
  for (const unit of units) {
    const list = byAsset.get(unit.assetId) || [];
    list.push(unit);
    byAsset.set(unit.assetId, list);
  }
  for (const assetUnits of byAsset.values()) {
    let currentScope = null;
    let currentLocatorType = null;
    for (const unit of [...assetUnits].sort(
      (left, right) => Number(left.sequence || 0) - Number(right.sequence || 0),
    )) {
      if (currentLocatorType && currentLocatorType !== unit.locatorType)
        currentScope = null;
      currentLocatorType = unit.locatorType;
      currentScope = explicitLotScope(unit.text) || currentScope;
      result.set(unit._id, currentScope);
    }
  }
  return result;
}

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
  const rawText = String(text || "").replace(/\r\n?/g, "\n");
  const normalizedText = ["table", "xlsx_range"].includes(locatorType)
    ? rawText
        .split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .filter(Boolean)
        .join("\n")
        .trim()
    : rawText.replace(/\s+/g, " ").trim();
  const identity = `${importId}:${asset._id}:${locatorType}:${JSON.stringify(locator)}`;
  return {
    _id: `source-${hash(identity).slice(0, 32)}`,
    importId,
    assetId: asset._id,
    assetName: asset.name,
    parentAssetId: asset.parentAssetId || documentParent(asset) || null,
    embeddedPath: asset.embeddedPath || null,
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

function documentParent(asset) {
  return asset.virtual ? asset.parentAssetId : null;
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
  const embeddedAssetCount = assets.filter(
    (asset) => asset.parentAssetId || asset.virtual,
  ).length;
  const unreadableEmbeddedObjectCount = assetAccounting.reduce(
    (total, item) => total + Number(item.unreadableEmbeddedObjectCount || 0),
    0,
  );
  return {
    manifest: {
      _id: `manifest-${hash(importId).slice(0, 24)}`,
      importId,
      parserVersion: CONTRACT_SOURCE_PARSER_VERSION,
      assetCount: assets.length,
      uploadedAssetCount: assets.length - embeddedAssetCount,
      embeddedAssetCount,
      unreadableEmbeddedObjectCount,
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
  const scopedLots = lotScopeByUnit(units);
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
        scopeTag: scopedLots.get(unit._id) || null,
      };

    let assignments = Object.entries(routeKeywords)
      .filter(([, keywords]) =>
        keywords.some((keyword) => haystack.includes(keyword)),
      )
      .map(([route]) => route);
    if (assignments.includes("delivery")) assignments.push("planning");
    const hasProjectTiming =
      calendarDatePattern.test(haystack) && projectTimingPattern.test(haystack);
    const hasNamedRole = namedRolePattern.test(haystack);
    const isLeadingUnit = leadingUnitIds.has(`${unit.assetId}:${unit._id}`);
    if (hasProjectTiming || hasNamedRole || isLeadingUnit)
      assignments.push("project");
    if (hasProjectTiming) assignments.push("schedule", "planning");
    if (hasNamedRole || isLeadingUnit) assignments.push("planning");
    if (unit.locatorType === "table" && staffingRolePattern.test(haystack)) {
      assignments = assignments.filter(
        (assignment) =>
          !["delivery", "reporting", "schedule"].includes(assignment),
      );
      assignments.push("project", "planning");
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
      scopeTag: scopedLots.get(unit._id) || null,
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
        `[sourceUnitId=${unit._id}; assetId=${unit.assetId}; locator=${unit.locatorType}; context=${unit.contextType || "GENERAL"}; scope=${unit.scopeTag || "UNSCOPED"}; page=${unit.page ?? ""}; section=${unit.section ?? ""}; range=${unit.range ?? ""}]\n${unit.text}`,
    )
    .join("\n\n");
}
