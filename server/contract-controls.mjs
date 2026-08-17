import { createHash } from "node:crypto";

function normalized(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function sourceRef(unit, excerpt) {
  const text = normalized(excerpt);
  return {
    sourceUnitId: unit._id,
    assetId: unit.assetId,
    locatorType: unit.locatorType || "document",
    page: unit.page ?? null,
    paragraph: unit.paragraph ?? null,
    table: unit.table ?? null,
    section: unit.section ?? null,
    range: unit.range ?? null,
    excerpt: text,
    excerptHash: createHash("sha256").update(text).digest("hex"),
  };
}

function exactMatch(unit, pattern) {
  const match = normalized(unit.text).match(pattern);
  return match ? { match, reference: sourceRef(unit, match[0]) } : null;
}

function stableControlId(category, reference) {
  return `control-${createHash("sha256")
    .update(`${category}:${reference.sourceUnitId}:${reference.excerptHash}`)
    .digest("hex")
    .slice(0, 20)}`;
}

export function buildDeterministicContractControls(sourceUnits = []) {
  const controls = [];
  const add = (category, title, found, extra = {}) => {
    if (!found) return;
    controls.push({
      id: stableControlId(category, found.reference),
      category,
      title,
      assertionType: "CONTRACTUAL",
      status: "NOT_CONFIRMED",
      sourceRefs: [found.reference],
      ...extra,
    });
  };
  for (const unit of sourceUnits) {
    add(
      "PERFORMANCE",
      "Performance below contractual profile",
      exactMatch(
        unit,
        /performance(?:\s+is)?\s+below\s+(\d{1,3})%\s+of\s+(?:the\s+)?profile(?:[^.]{0,100}?two\s+consecutive\s+quarters)?/i,
      ),
      (() => {
        const match = normalized(unit.text).match(
          /performance(?:\s+is)?\s+below\s+(\d{1,3})%/i,
        );
        return match ? { threshold: Number(match[1]), unit: "percent" } : {};
      })(),
    );
    add(
      "PERFORMANCE_IMPROVEMENT",
      "Performance Improvement Plan",
      exactMatch(
        unit,
        /Performance Improvement Plan[\s\S]{0,220}?normally\s+(?:be\s+for\s+a\s+period\s+of|cover)\s+(\d+)\s+months?(?:\s+duration)?/i,
      ),
      (() => {
        const match = normalized(unit.text).match(
          /normally\s+(?:be\s+for\s+a\s+period\s+of|cover)\s+(\d+)\s+months?/i,
        );
        return match ? { durationMonths: Number(match[1]) } : {};
      })(),
    );
    add(
      "RETENTION",
      "Financial record retention",
      exactMatch(
        unit,
        /(?:(?:financial|project|capital asset)?\s*records?[^.]{0,120}?(?:retained?|maintain(?:ed)?)\s+(?:the\s+records?\s+)?for\s+(?:a\s+period\s+of\s+)?(?:seven|\d+)\s+years?|(?:maintain|keep|retain)[^.]{0,180}?(?:financial|project|capital asset)?\s*records?[^.]{0,80}?for\s+(?:a\s+period\s+of\s+)?(?:seven|\d+)\s+years?)[^.]*/i,
      ),
      (() => {
        const match = normalized(unit.text).match(
          /(?:retain(?:ed)?|maintain(?:ed)?|keep)[^.]{0,220}?\bfor\s+(?:a\s+period\s+of\s+)?(seven|\d+)\s+years?|\brecords?\b[^.]{0,120}?(?:retained?|maintain(?:ed)?)\s+(?:the\s+records?\s+)?for\s+(?:a\s+period\s+of\s+)?(seven|\d+)\s+years?/i,
        );
        if (!match) return {};
        const duration = match[1] || match[2];
        return {
          retentionYears:
            duration.toLowerCase() === "seven" ? 7 : Number(duration),
        };
      })(),
    );
  }
  return [
    ...new Map(
      controls.map((control) => [`${control.category}:${control.title}`, control]),
    ).values(),
  ].map((control) => ({
    ...control,
    sourceRefs: controls
      .filter(
        (candidate) =>
          candidate.category === control.category &&
          candidate.title === control.title,
      )
      .flatMap((candidate) => candidate.sourceRefs),
  }));
}

const periodAliases = Object.freeze({
  "apr-jun": "Apr-Jun",
  "april-june": "Apr-Jun",
  "jul-sep": "Jul-Sep",
  "july-september": "Jul-Sep",
  "oct-dec": "Oct-Dec",
  "october-december": "Oct-Dec",
  "jan-mar": "Jan-Mar",
  "january-march": "Jan-Mar",
});

function periodLabel(value) {
  const key = normalized(value)
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, "");
  return periodAliases[key] || normalized(value);
}

function pipeRows(text) {
  return String(text || "")
    .split(/\n+/)
    .map((line) => line.split("|").map(normalized))
    .filter((cells) => cells.length >= 2 && cells.some(Boolean));
}

function amount(value) {
  const parsed = Number(String(value || "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function fundingProfile(unit, rows) {
  if (!/relating quarter/i.test(rows[0]?.join(" ") || "")) return null;
  const periods = [];
  let currentPeriod = null;
  for (const cells of rows.slice(1)) {
    if (/\d{2}\/\d{2}\/\d{2}/.test(cells[0] || ""))
      currentPeriod = cells[0];
    const totalIndex = cells.findIndex((cell) => /^total$/i.test(cell));
    if (!currentPeriod || totalIndex < 0) continue;
    const targetValue = amount(cells[totalIndex + 1]);
    if (targetValue == null) continue;
    periods.push({ label: currentPeriod, targetValue });
  }
  if (!periods.length) return null;
  const reference = sourceRef(unit, unit.text);
  return {
    id: `target-${createHash("sha256")
      .update(`${unit._id}:available-grant`)
      .digest("hex")
      .slice(0, 20)}`,
    metric: "Available Grant",
    metricType: "FINANCE",
    unit: "GBP",
    periods,
    total: periods.reduce((sum, period) => sum + period.targetValue, 0),
    assertionType: "CONTRACTUAL",
    status: "NOT_CONFIRMED",
    sourceRefs: [reference],
  };
}

function annualFundingProfile(unit, rows) {
  if (!/financial year/i.test(rows[0]?.join(" ") || "")) return null;
  const row = rows.slice(1).find((cells) => cells.some((cell) => /£/.test(cell)));
  if (!row) return null;
  const statedTotal = amount(row.find((cell) => /£/.test(cell)));
  if (statedTotal == null) return null;
  return {
    id: `target-${createHash("sha256")
      .update(`${unit._id}:annual-grant-award`)
      .digest("hex")
      .slice(0, 20)}`,
    metric: "Annual Grant Award",
    metricType: "FINANCE",
    unit: "GBP",
    periods: [{ label: row[0] || "Annual", targetValue: statedTotal }],
    total: statedTotal,
    assertionType: "CONTRACTUAL",
    status: "NOT_CONFIRMED",
    sourceRefs: [sourceRef(unit, row.join(" | "))],
  };
}

export function buildQuarterlyTargetProfile(sourceUnits = []) {
  const profiles = [];
  for (const unit of sourceUnits) {
    const rows = pipeRows(unit.text);
    if (rows.length < 2) continue;
    const funding = fundingProfile(unit, rows);
    if (funding) profiles.push(funding);
    const annualFunding = annualFundingProfile(unit, rows);
    if (annualFunding) profiles.push(annualFunding);
    const headerIndex = rows.findIndex(
      (cells) =>
        cells.filter((cell) => /apr|jul|oct|jan/i.test(cell)).length >= 3,
    );
    if (headerIndex < 0) continue;
    const header = rows[headerIndex];
    for (const row of rows.slice(headerIndex + 1)) {
      const numeric = row.slice(1).map((value) => Number(value.replace(/,/g, "")));
      if (!row[0] || numeric.slice(0, 4).some((value) => !Number.isFinite(value)))
        continue;
      const periods = numeric.slice(0, 4).map((targetValue, index) => ({
        label: periodLabel(header[index + 1] || `Quarter ${index + 1}`),
        targetValue,
      }));
      const total = Number.isFinite(numeric[4])
        ? numeric[4]
        : periods.reduce((sum, period) => sum + period.targetValue, 0);
      profiles.push({
        id: `target-${createHash("sha256")
          .update(`${unit._id}:${row.join("|")}`)
          .digest("hex")
          .slice(0, 20)}`,
        metric: row[0],
        metricType: /£|grant profile|funding|expenditure/i.test(row[0])
          ? "FINANCE"
          : "OUTPUT_OR_OUTCOME",
        unit: /£/.test(row.join(" ")) ? "GBP" : "count",
        periods,
        total,
        assertionType: "CONTRACTUAL",
        status: "NOT_CONFIRMED",
        sourceRefs: [sourceRef(unit, row.join(" | "))],
      });
    }
    const unnamed = rows.find(
      (row, index) =>
        index > headerIndex &&
        !row[0] &&
        row.slice(1, 5).every((value) => Number.isFinite(Number(value))),
    );
    if (unnamed) {
      const labelUnit = sourceUnits.find(
        (candidate) =>
          candidate.assetId === unit.assetId &&
          /total number[^.]{0,100}?(?:business|enterprise)[^.]{0,100}?(?:engag|support)/i.test(
            candidate.text,
          ),
      );
      if (labelUnit) {
        const values = unnamed.slice(1).map((value) => Number(value));
        profiles.push({
          id: `target-${createHash("sha256")
            .update(`${unit._id}:${labelUnit._id}:${unnamed.join("|")}`)
            .digest("hex")
            .slice(0, 20)}`,
          metric: normalized(labelUnit.text),
          metricType: "OUTPUT_OR_OUTCOME",
          unit: "count",
          periods: values.slice(0, 4).map((targetValue, index) => ({
            label: periodLabel(header[index + 1]),
            targetValue,
          })),
          total: Number.isFinite(values[4])
            ? values[4]
            : values.slice(0, 4).reduce((sum, value) => sum + value, 0),
          assertionType: "CONTRACTUAL",
          status: "NOT_CONFIRMED",
          sourceRefs: [
            sourceRef(labelUnit, labelUnit.text),
            sourceRef(unit, unnamed.join(" | ")),
          ],
        });
      }
    }
  }
  const unique = [
    ...new Map(
      profiles.map((profile) => [
        `${profile.metricType}:${normalized(profile.metric)}:${profile.sourceRefs?.[0]?.assetId || ""}`,
        profile,
      ]),
    ).values(),
  ];
  const quarterlyGrant = unique.find(
    (profile) => profile.metric === "Available Grant",
  );
  const annualGrant = unique.find(
    (profile) => profile.metric === "Annual Grant Award",
  );
  if (quarterlyGrant && annualGrant && quarterlyGrant.total !== annualGrant.total) {
    const reviewNote = `Quarterly available-grant amounts total GBP ${quarterlyGrant.total.toLocaleString("en-GB")}, while the annual grant table states GBP ${annualGrant.total.toLocaleString("en-GB")}. The source conflict requires human confirmation.`;
    quarterlyGrant.status = "SOURCE_CONFLICT";
    quarterlyGrant.reviewNote = reviewNote;
    quarterlyGrant.sourceRefs = [
      ...quarterlyGrant.sourceRefs,
      ...annualGrant.sourceRefs,
    ];
    annualGrant.status = "SOURCE_CONFLICT";
    annualGrant.reviewNote = reviewNote;
    annualGrant.sourceRefs = [
      ...annualGrant.sourceRefs,
      ...quarterlyGrant.sourceRefs.slice(0, 1),
    ];
  }
  return unique;
}

function coverageCategory(value) {
  const text = normalized(value).toLowerCase();
  if (/data protection|personal data|information sharing/.test(text))
    return "DATA_PROTECTION";
  if (/procure|tender|supplier/.test(text)) return "PROCUREMENT";
  if (/variation|change control|amend/.test(text)) return "CHANGE_CONTROL";
  if (/clawback|reduce|withdraw|repay|recover/.test(text)) return "CLAWBACK";
  if (/retain|retention|records?/.test(text)) return "RETENTION";
  if (/performance|underperform|improvement plan/.test(text))
    return "PERFORMANCE";
  if (/report|evidence|audit|monitor/.test(text)) return "EVIDENCE_REPORTING";
  return "CONTRACT_COMPLIANCE";
}

export function buildContractControls(sourceUnits = [], coverage = []) {
  const deterministic = buildDeterministicContractControls(sourceUnits);
  const extracted = coverage
    .filter((row) => row?.clause && row?.sourceRefs?.length)
    .map((row) => {
      const reference = row.sourceRefs[0];
      const category = coverageCategory(
        `${row.clause} ${row.reason || ""} ${reference.excerpt || ""}`,
      );
      return {
        id: stableControlId(category, reference),
        category,
        title: normalized(row.clause),
        description: normalized(row.reason),
        assertionType: "CONTRACTUAL",
        status: "NOT_CONFIRMED",
        coverageStatus: row.status || "EXTRACTED",
        sourceRefs: row.sourceRefs,
      };
    });
  return [
    ...new Map(
      [...deterministic, ...extracted].map((control) => [
        `${control.category}:${normalized(control.title)}:${control.sourceRefs?.[0]?.excerptHash || control.sourceRefs?.[0]?.excerpt || ""}`,
        control,
      ]),
    ).values(),
  ];
}
