import { createHash } from "node:crypto";

const resolvableCollections = new Set([
  "obligations",
  "outputs",
  "planItems",
  "coverage",
  "targetProfile",
  "contractControls",
]);

function normalized(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function meaningfulTokens(value) {
  return new Set(
    normalized(value)
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 3),
  );
}

function targetAtPath(proposal, path) {
  const [section, key, ...rest] = String(path || "").split(".");
  if (!section || rest.length)
    throw new Error("The validation path is not supported");
  if (section === "finance" && key === undefined) {
    if (!proposal.finance)
      throw new Error("The finance record no longer exists");
    return { section: "finance", key: null, target: proposal.finance };
  }
  if (key === undefined)
    throw new Error("The validation path is not supported");
  if (section === "project") {
    const target = proposal.project?.[key];
    if (!target) throw new Error("The project field no longer exists");
    return { section, key, target };
  }
  if (!resolvableCollections.has(section) || !/^\d+$/.test(key))
    throw new Error("The validation path is not supported");
  const index = Number(key);
  const target = proposal[section]?.[index];
  if (!target) throw new Error("The proposal row no longer exists");
  return { section, key: index, target };
}

function targetPhrases(target) {
  const values = [
    target?.value,
    target?.title,
    target?.name,
    target?.description,
    target?.clause,
    target?.requirement,
    target?.evidence,
    target?.code,
  ];
  return [
    ...new Set(
      values.map((value) => String(value || "").trim()).filter(Boolean),
    ),
  ].sort((left, right) => right.length - left.length);
}

function locatorLabel(unit) {
  if (unit.section) return unit.section;
  if (unit.paragraph) return `Paragraph ${unit.paragraph}`;
  if (unit.page) return `Page ${unit.page}`;
  if (unit.table) return `Table ${unit.table}`;
  if (unit.range) return unit.range;
  return "Source document";
}

function exactExcerpt(sourceText, phrases) {
  const compactSource = String(sourceText || "")
    .replace(/\s+/g, " ")
    .trim();
  const compactLower = compactSource.toLowerCase();
  for (const phrase of phrases) {
    const compactPhrase = String(phrase).replace(/\s+/g, " ").trim();
    if (
      compactPhrase.length >= 12 &&
      compactLower.includes(compactPhrase.toLowerCase())
    )
      return compactSource.slice(
        compactLower.indexOf(compactPhrase.toLowerCase()),
        compactLower.indexOf(compactPhrase.toLowerCase()) +
          compactPhrase.length,
      );
  }
  return compactSource.slice(0, 500);
}

function rankUnit(unit, phrases) {
  const source = normalized(unit.text);
  if (!source) return { score: 0, matchType: "NO_MATCH" };
  const exact = phrases.find(
    (phrase) =>
      normalized(phrase).length >= 12 && source.includes(normalized(phrase)),
  );
  if (exact) return { score: 1, matchType: "EXACT" };
  const sourceTokens = meaningfulTokens(source);
  let best = 0;
  for (const phrase of phrases) {
    const tokens = meaningfulTokens(phrase);
    if (!tokens.size) continue;
    const overlap = [...tokens].filter((token) =>
      sourceTokens.has(token),
    ).length;
    best = Math.max(best, overlap / tokens.size);
  }
  return {
    score: Number(best.toFixed(3)),
    matchType: best >= 0.45 ? "LEXICAL" : "WEAK",
  };
}

function sourceRefFromUnit(unit, excerpt) {
  const exact = String(excerpt || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return {
    sourceUnitId: unit._id,
    assetId: unit.assetId,
    locatorType: unit.locatorType || "document",
    page: unit.page || null,
    paragraph: unit.paragraph || null,
    table: unit.table || null,
    section: unit.section || null,
    range: unit.range || null,
    excerpt: exact,
    excerptHash: createHash("sha256").update(exact).digest("hex"),
  };
}

export function suggestValidationSources(proposal, path, sourceUnits = []) {
  const { target } = targetAtPath(proposal, path);
  const phrases = targetPhrases(target);
  return sourceUnits
    .map((unit) => {
      const ranking = rankUnit(unit, phrases);
      const excerpt = exactExcerpt(unit.text, phrases);
      return {
        sourceUnitId: unit._id,
        assetId: unit.assetId,
        locatorType: unit.locatorType || "document",
        page: unit.page || null,
        paragraph: unit.paragraph || null,
        table: unit.table || null,
        section: unit.section || null,
        range: unit.range || null,
        locatorLabel: locatorLabel(unit),
        excerpt,
        ...ranking,
      };
    })
    .filter((suggestion) => suggestion.score >= 0.2)
    .sort((left, right) => right.score - left.score)
    .slice(0, 5);
}

export function applyValidationResolution(
  proposal,
  resolution,
  sourceUnits = [],
  actor,
) {
  const next = structuredClone(proposal || {});
  const { section, target } = targetAtPath(next, resolution.path);
  const now = new Date();
  const actorId = actor?._id;
  if (!actorId) throw new Error("A review actor is required");

  if (resolution.decision === "ACCEPT_DISCREPANCY") {
    if (section !== "targetProfile")
      throw new Error(
        "Only a documented contract-value discrepancy can be accepted this way",
      );
    const conflictNote = target.reviewNote;
    const matchingTargets = (next.targetProfile || []).filter(
      (candidate) =>
        candidate.status === "SOURCE_CONFLICT" &&
        normalized(candidate.reviewNote) === normalized(conflictNote),
    );
    if (!matchingTargets.length)
      throw new Error("The documented discrepancy no longer exists");
    for (const candidate of matchingTargets) {
      candidate.origin = "HUMAN";
      candidate.humanConfirmedBy = actorId;
      candidate.humanConfirmedAt = now;
      candidate.compositeConfidence = 1;
      candidate.status = "HUMAN_CONFIRMED";
      candidate.resolutionStatus = "HUMAN_PROVIDED";
      candidate.resolutionDecision = "ACCEPT_DISCREPANCY";
      candidate.sourceConflictNote = candidate.sourceConflictNote || conflictNote;
      candidate.resolutionReason = resolution.reason;
      candidate.reviewNote = resolution.reason;
      candidate.reviewedBy = actorId;
      candidate.reviewedAt = now;
    }
    return next;
  }

  if (resolution.decision === "USE_SOURCE") {
    const unit = sourceUnits.find(
      (candidate) => candidate._id === resolution.sourceUnitId,
    );
    if (!unit) throw new Error("The selected source unit is not available");
    const suggestion = suggestValidationSources(next, resolution.path, [
      unit,
    ])[0];
    if (!suggestion)
      throw new Error("The selected source does not support this item");
    const sourceRef = sourceRefFromUnit(unit, suggestion.excerpt);
    target.sourceRefs = [
      ...(target.sourceRefs || []).filter(
        (ref) => ref.sourceUnitId !== sourceRef.sourceUnitId,
      ),
      sourceRef,
    ];
    target.origin = "AGENT";
    delete target.humanConfirmedBy;
    delete target.humanConfirmedAt;
    target.resolutionStatus = "SOURCE_LINKED";
  } else if (resolution.decision === "HUMAN_PROVIDED") {
    if (section === "project" && resolution.value !== undefined)
      target.value = resolution.value || null;
    target.origin = "HUMAN";
    target.humanConfirmedBy = actorId;
    target.humanConfirmedAt = now;
    target.compositeConfidence = 1;
    target.resolutionStatus = "HUMAN_PROVIDED";
    if (section === "targetProfile") {
      target.status = "HUMAN_CONFIRMED";
    } else {
      target.sourceRefs = [];
    }
    if (section !== "targetProfile" && "status" in target)
      target.status =
        target.value === null || target.value === "" ? "MISSING" : "EXPLICIT";
  } else if (resolution.decision === "EXCLUDE") {
    if (section === "project" || section === "finance")
      throw new Error("Core project and finance fields cannot be excluded");
    target.reviewStatus = "EXCLUDED";
    target.resolutionStatus = "EXCLUDED";
  } else {
    throw new Error("The validation decision is not supported");
  }

  target.resolutionReason = resolution.reason;
  target.reviewNote = resolution.reason;
  target.reviewedBy = actorId;
  target.reviewedAt = now;
  return next;
}
