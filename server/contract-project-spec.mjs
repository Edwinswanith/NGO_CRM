export const CONTRACT_PROJECT_SPEC_VERSION = "contract-project-spec-v1";

const authorityByType = Object.freeze({
  EXECUTED_CONTRACT: 100,
  SIGNED_VARIATION: 90,
  AWARD_LETTER: 80,
  SCHEDULE: 70,
  APPLICATION: 60,
  REPORTING_TEMPLATE: 50,
  SUPPORTING_DOCUMENT: 40,
});

function clone(value) {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value));
}

function contractFamilyFrom(value) {
  const text = String(value || "").toUpperCase();
  if (text.includes("GRANT") || text.includes("FUNDING")) return "GRANT";
  if (text.includes("SERVICE") || text.includes("SUPPLIER")) return "SERVICE";
  if (text.includes("PARTNERSHIP") || text.includes("COLLABORATION"))
    return "PARTNERSHIP";
  if (text.includes("APPLICATION") || text.includes("CALL"))
    return "APPLICATION";
  return "OTHER";
}

function collectSourceUnitIds(value, result = new Set()) {
  if (!value || typeof value !== "object") return result;
  if (Array.isArray(value)) {
    for (const item of value) collectSourceUnitIds(item, result);
    return result;
  }
  if (typeof value.sourceUnitId === "string") result.add(value.sourceUnitId);
  for (const child of Object.values(value)) collectSourceUnitIds(child, result);
  return result;
}

function sourceRegisterFor(value, sourceUnits = []) {
  const referencedIds = collectSourceUnitIds(value);
  return sourceUnits
    .filter((unit) => referencedIds.has(unit._id))
    .map((unit) => ({
      sourceUnitId: unit._id,
      assetId: unit.assetId,
      locatorType: unit.locatorType || null,
      page: unit.page ?? null,
      paragraph: unit.paragraph ?? null,
      table: unit.table ?? null,
      sheet: unit.sheet ?? null,
      range: unit.range ?? null,
      authorityRank: Number(unit.authorityRank || 0),
      text: unit.text,
    }));
}

function orderedDocuments(documents = []) {
  return [...documents]
    .map((document) => ({
      ...clone(document),
      authorityRank:
        Number(document.authorityRank) ||
        authorityByType[document.documentType] ||
        0,
    }))
    .sort(
      (left, right) =>
        right.authorityRank - left.authorityRank ||
        String(left.assetId || "").localeCompare(String(right.assetId || "")),
    );
}

export function buildCanonicalPlanningContext({ results = {}, sourceUnits = [] }) {
  const project = results.project || {};
  const archetype =
    project.documentProfile?.archetype ||
    project.facts?.find((fact) => fact.field === "type")?.value ||
    null;
  const documents = orderedDocuments(project.documents || []);
  const context = {
    schemaVersion: CONTRACT_PROJECT_SPEC_VERSION,
    contractFamily: contractFamilyFrom(archetype),
    documentProfile: clone(project.documentProfile || {}),
    documents,
    projectFacts: clone(project.facts || []),
    obligations: clone(results.delivery?.obligations || []),
    outputs: clone(results.delivery?.outputs || []),
    scheduleFacts: clone(results.schedule?.scheduleItems || []),
    planningCandidates: clone(results.planning?.activities || []),
    planningQuestions: clone(results.planning?.openQuestions || []),
    finance: clone(
      results.finance?.finance || results.finance?.financeCandidates || null,
    ),
    workbookFindings: clone(results.finance?.workbookFindings || []),
    reportingModules: clone(results.reporting?.reportingModules || []),
    reportingCoverage: clone(results.reporting?.coverage || []),
    sourceAccounting: {
      sourceUnitCount: sourceUnits.length,
      duplicateUnitCount: sourceUnits.filter((unit) => unit.duplicateOf).length,
      readableUnitCount: sourceUnits.filter(
        (unit) => !unit.quality || unit.quality === "READABLE",
      ).length,
    },
  };
  return {
    ...context,
    sourceRegister: sourceRegisterFor(context, sourceUnits),
  };
}

export function buildCanonicalContractProjectSpec({
  importId,
  proposalVersion,
  proposal = {},
  profile = {},
  sourceUnits = [],
  validationIssues = [],
  questions = [],
  review = null,
}) {
  const familySource =
    profile.contractFamily ||
    profile.archetype ||
    profile.documentProfile?.archetype ||
    proposal.project?.type?.value ||
    "";
  const spec = {
    schemaVersion: CONTRACT_PROJECT_SPEC_VERSION,
    importId,
    proposalVersion,
    contractFamily: contractFamilyFrom(familySource),
    documents: orderedDocuments(profile.documents || []),
    project: clone(proposal.project || {}),
    deliveryPlan: clone(proposal.planItems || []),
    obligations: clone(proposal.obligations || []),
    outputs: clone(proposal.outputs || []),
    finance: clone(proposal.finance || null),
    performanceTargets: clone(proposal.targetProfile || []),
    reportingModules: clone(proposal.reportingModules || []),
    assurance: {
      coverage: clone(proposal.coverage || []),
      contractControls: clone(proposal.contractControls || []),
      sourcePackage: clone(proposal.sourcePackage || null),
      validationIssues: clone(validationIssues),
    },
    humanInputRequirements: clone(questions),
    review: clone(review),
  };
  return {
    ...spec,
    sourceRegister: sourceRegisterFor(spec, sourceUnits),
  };
}
