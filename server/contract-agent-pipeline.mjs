import { createHash, randomUUID } from "node:crypto";
import {
  buildCompositeConfidence,
  buildContractProposal,
  orderDocumentPackage,
} from "./contract-intelligence.mjs";
import {
  embeddedAssetsFromParsedDocuments,
  flattenParsedDocuments,
  parseAsset,
} from "./document-parsers.mjs";
import {
  buildSourceManifest,
  routeSourceUnits,
} from "./contract-source-manifest.mjs";
import { contractProcessor } from "./contract-runtime.mjs";
import {
  buildCanonicalContractProjectSpec,
  buildCanonicalPlanningContext,
} from "./contract-project-spec.mjs";
export {
  buildContractControls,
  buildDeterministicContractControls,
  buildQuarterlyTargetProfile,
} from "./contract-controls.mjs";
import {
  buildContractControls,
  buildDeterministicContractControls,
  buildQuarterlyTargetProfile,
} from "./contract-controls.mjs";

export const CONTRACT_PIPELINE_VERSION = "contract-pipeline-v5";

export const processingStageDefinitions = Object.freeze([
  ["ingest", "Read source documents"],
  ["classify", "Classify and route source units"],
  ["project", "Extract project details"],
  ["delivery", "Extract obligations and outputs"],
  ["schedule", "Extract schedule and Gantt"],
  ["planning", "Build source-backed delivery plan"],
  ["finance", "Validate finance and workbooks"],
  ["reporting", "Extract reporting and compliance"],
  ["reconcile", "Reconcile contract sources"],
  ["review", "Independently review the project specification"],
  ["verify", "Verify citations and deterministic rules"],
  ["human-review", "Prepare human review"],
]);

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

export function createProcessingRun({
  importId,
  version,
  processor,
  assetCount,
}) {
  const now = new Date();
  return {
    _id: `processing-${sha256(`${importId}:v${version}:${CONTRACT_PIPELINE_VERSION}`).slice(0, 24)}`,
    importId,
    proposalVersion: version,
    pipelineVersion: CONTRACT_PIPELINE_VERSION,
    processor,
    assetCount,
    status: "RUNNING",
    currentStage: "ingest",
    progress: 0,
    stages: processingStageDefinitions.map(([id, label]) => ({
      id,
      label,
      status: "PENDING",
      startedAt: null,
      completedAt: null,
      detail: null,
    })),
    questions: [],
    startedAt: now,
    updatedAt: now,
  };
}

function proposalField(
  value,
  sourceRefs = [],
  confidence = 0,
  reviewNote = null,
  { passesAgree = false, deterministicValid = true } = {},
) {
  const present = value !== undefined && value !== null && value !== "";
  return {
    value: present ? value : null,
    status: present ? "EXPLICIT" : "MISSING",
    compositeConfidence: present
      ? buildCompositeConfidence({
          modelConfidence: confidence,
          hasSource: sourceRefs.length > 0,
          passesAgree,
          deterministicValid,
        })
      : 0,
    sourceRefs,
    reviewNote,
  };
}

export function resolveProjectFacts(facts = []) {
  const fieldNames = [
    "name",
    "type",
    "startDate",
    "endDate",
    "description",
    "leadId",
    "managerId",
    "reportingToId",
    "managerRole",
    "reportingLine",
  ];
  return Object.fromEntries(
    fieldNames.map((field) => {
      const candidates = facts
        .filter(
          (candidate) => candidate.field === field && candidate.value != null,
        )
        .sort(
          (left, right) =>
            Number(right.confidence || 0) - Number(left.confidence || 0),
        );
      if (!candidates.length) return [field, proposalField(null)];
      const distinct = [
        ...new Set(
          candidates.map((candidate) => String(candidate.value).trim()),
        ),
      ];
      const selected = candidates[0];
      const resolved = proposalField(
        selected.value,
        selected.sourceRefs || [],
        selected.confidence,
        distinct.length > 1
          ? `Specialist agents returned conflicting values: ${distinct.join("; ")}`
          : null,
        {
          passesAgree: candidates.length > 1 && distinct.length === 1,
          deterministicValid: true,
        },
      );
      if (distinct.length > 1) resolved.status = "CONFLICT";
      return [field, resolved];
    }),
  );
}

function sourceTargets(proposal) {
  const targets = [];
  const requiresCitation = (value) =>
    value?.reviewStatus !== "EXCLUDED" &&
    value?.resolutionStatus !== "EXCLUDED" &&
    !(value?.origin === "HUMAN" && Boolean(value.humanConfirmedBy));
  for (const [field, value] of Object.entries(proposal.project || {})) {
    if (value?.value != null && value.value !== "" && requiresCitation(value))
      targets.push({ path: `project.${field}`, value });
  }
  for (const [index, obligation] of (proposal.obligations || []).entries())
    if (requiresCitation(obligation))
      targets.push({ path: `obligations.${index}`, value: obligation });
  for (const [index, output] of (proposal.outputs || []).entries())
    if (requiresCitation(output))
      targets.push({ path: `outputs.${index}`, value: output });
  for (const [index, item] of (proposal.planItems || []).entries())
    if (requiresCitation(item))
      targets.push({ path: `planItems.${index}`, value: item });
  if (
    proposal.finance &&
    requiresCitation(proposal.finance) &&
    [
      proposal.finance.contractValue,
      proposal.finance.approvedBudget,
      proposal.finance.matchFunding,
    ].some((value) => value !== null && value !== undefined && value !== "")
  )
    targets.push({ path: "finance", value: proposal.finance });
  for (const [index, coverage] of (proposal.coverage || []).entries()) {
    if (coverage.status !== "EXCLUDED" && requiresCitation(coverage))
      targets.push({ path: `coverage.${index}`, value: coverage });
  }
  for (const [index, target] of (proposal.targetProfile || []).entries())
    if (requiresCitation(target))
      targets.push({ path: `targetProfile.${index}`, value: target });
  for (const [index, control] of (proposal.contractControls || []).entries())
    if (requiresCitation(control))
      targets.push({ path: `contractControls.${index}`, value: control });
  return targets;
}

export function verifySourceBackedProposal(proposal, sourceUnits) {
  const issues = [];
  const unitById = new Map(sourceUnits.map((unit) => [unit._id, unit]));
  for (const target of sourceTargets(proposal)) {
    const refs = target.value.sourceRefs || [];
    if (!refs.length) {
      issues.push({
        code: "MISSING_SOURCE_REFERENCE",
        severity: "BLOCKER",
        message: `${target.path} has no source reference`,
        path: target.path,
        sourceRefs: [],
      });
      continue;
    }
    for (const ref of refs) {
      const unit = unitById.get(ref.sourceUnitId);
      if (!unit || unit.assetId !== ref.assetId) {
        issues.push({
          code: "UNKNOWN_SOURCE_UNIT",
          severity: "BLOCKER",
          message: `${target.path} cites an unknown source unit`,
          path: target.path,
          sourceRefs: [ref],
        });
        continue;
      }
      const excerpt = String(ref.excerpt || "")
        .replace(/\s+/g, " ")
        .trim();
      const sourceText = String(unit.text || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!excerpt || !sourceText.includes(excerpt))
        issues.push({
          code: "SOURCE_EXCERPT_MISMATCH",
          severity: "BLOCKER",
          message: `${target.path} is not supported by its quoted source`,
          path: target.path,
          sourceRefs: [ref],
        });
      if (ref.excerptHash && ref.excerptHash !== sha256(excerpt))
        issues.push({
          code: "SOURCE_EXCERPT_HASH_MISMATCH",
          severity: "BLOCKER",
          message: `${target.path} source excerpt failed its integrity check`,
          path: target.path,
          sourceRefs: [ref],
        });
    }
  }
  return issues;
}

function dateOnly(value) {
  if (!value) return null;
  const candidate = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return null;
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === candidate
    ? candidate
    : null;
}

export function validateOperationalPlan(proposal) {
  const issues = [];
  const indexedRows = (proposal.planItems || [])
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.reviewStatus !== "EXCLUDED");
  const rows = indexedRows.map(({ item }) => item);
  const originalIndexById = new Map(
    indexedRows.map(({ item, index }) => [item.id, index]),
  );
  const idSet = new Set(rows.map((item) => item.id));
  const projectStart = dateOnly(proposal.project?.startDate?.value);
  const projectEnd = dateOnly(proposal.project?.endDate?.value);
  const activeIds = new Set();
  const visitedIds = new Set();
  const visit = (item) => {
    if (activeIds.has(item.id)) {
      issues.push({
        code: "PLAN_DEPENDENCY_CYCLE",
        severity: "BLOCKER",
        path: `planItems.${originalIndexById.get(item.id)}`,
        message: `${item.name} is part of a circular dependency`,
        sourceRefs: item.sourceRefs || [],
      });
      return;
    }
    if (visitedIds.has(item.id)) return;
    activeIds.add(item.id);
    for (const dependencyId of item.dependencyIds || []) {
      const dependency = rows.find(
        (candidate) => candidate.id === dependencyId,
      );
      if (dependency) visit(dependency);
    }
    activeIds.delete(item.id);
    visitedIds.add(item.id);
  };

  for (const { item, index } of indexedRows) {
    const start = dateOnly(item.startDate);
    const end = dateOnly(item.endDate || item.startDate);
    if (item.dateBasis === "EXACT" && (!start || !end))
      issues.push({
        code: "EXACT_PLAN_DATE_MISSING",
        severity: "BLOCKER",
        path: `planItems.${index}`,
        message: `${item.name} is labelled exact but has no valid full date`,
        sourceRefs: item.sourceRefs || [],
      });
    if (start && end && end < start)
      issues.push({
        code: "INVALID_PLAN_DATE_ORDER",
        severity: "BLOCKER",
        path: `planItems.${index}`,
        message: `${item.name} ends before it starts`,
        sourceRefs: item.sourceRefs || [],
      });
    if (
      start &&
      projectStart &&
      start < projectStart &&
      item.dateBasis !== "EXACT"
    )
      issues.push({
        code: "INFERRED_PLAN_OUTSIDE_PROJECT",
        severity: "BLOCKER",
        path: `planItems.${index}`,
        message: `${item.name} starts before the supported project period`,
        sourceRefs: item.sourceRefs || [],
      });
    if (end && projectEnd && end > projectEnd && item.dateBasis !== "EXACT")
      issues.push({
        code: "INFERRED_PLAN_OUTSIDE_PROJECT",
        severity: "BLOCKER",
        path: `planItems.${index}`,
        message: `${item.name} ends after the supported project period`,
        sourceRefs: item.sourceRefs || [],
      });
    for (const dependencyId of item.dependencyIds || [])
      if (!idSet.has(dependencyId))
        issues.push({
          code: "UNKNOWN_PLAN_DEPENDENCY",
          severity: "BLOCKER",
          path: `planItems.${index}`,
          message: `${item.name} references an unknown dependency`,
          sourceRefs: item.sourceRefs || [],
        });
  }
  for (const item of rows) visit(item);
  return [
    ...new Map(
      issues.map((issue) => [
        `${issue.code}:${issue.path}:${issue.message}`,
        issue,
      ]),
    ).values(),
  ];
}

export function validateProposalConsistency(proposal) {
  const targetConflicts = (proposal.targetProfile || [])
    .map((target, index) => ({ target, index }))
    .filter(
      ({ target }) =>
        target.status === "SOURCE_CONFLICT" &&
        target.resolutionStatus !== "HUMAN_PROVIDED" &&
        target.reviewStatus !== "EXCLUDED",
    )
    .map(({ target, index }) => ({
      code: "SOURCE_VALUE_CONFLICT",
      severity: "BLOCKER",
      path: `targetProfile.${index}`,
      message:
        target.reviewNote ||
        `${target.metric || target.name || "Contract value"} contains conflicting source values`,
      sourceRefs: target.sourceRefs || [],
    }));
  return [...targetConflicts, ...validateOperationalPlan(proposal)];
}

const boundaryPatterns = {
  start: /\b(?:commencement|start|begin|grant period start)\b/i,
  end: /\b(?:completion|end|close|grant period end)\b/i,
};

function boundaryDate(value) {
  return dateOnly(value?.value ?? value);
}

function mergeBoundaryAliases(rows, date, pattern) {
  const aliases = rows.filter(
    (row) =>
      dateOnly(row.startDate) === date && pattern.test(String(row.name || "")),
  );
  if (aliases.length < 2) return rows;
  const keep = aliases[0];
  const aliasIds = new Set(aliases.slice(1).map((row) => row.id));
  return rows
    .filter((row) => !aliasIds.has(row.id))
    .map((row) =>
      row.id === keep.id
        ? {
            ...row,
            sourceRefs: mergeSourceRefs(
              ...aliases.map((alias) => alias.sourceRefs || []),
            ),
          }
        : row,
    );
}

function mergeBoundaryObligations(rows, date, key, projectSourceRefs) {
  const pattern = boundaryPatterns[key];
  const aliases = (rows || [])
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => {
      const name = String(row.name || row.title || "");
      const milestone = [row.type, row.kind]
        .filter(Boolean)
        .some((value) => String(value).toUpperCase() === "MILESTONE");
      const matchesName =
        pattern.test(name) || (key === "end" && /\bgrant period\b/i.test(name));
      return (
        milestone &&
        dateOnly(row.dueDate || row.endDate || row.startDate) === date &&
        matchesName
      );
    });
  if (!aliases.length) return rows;
  const keep =
    aliases.find(({ row }) => (row.sourceRefs || []).length > 0) || aliases[0];
  const aliasIndexes = new Set(aliases.map(({ index }) => index));
  const sourceRefs = mergeSourceRefs(
    projectSourceRefs,
    ...aliases.map(({ row }) => row.sourceRefs || []),
  );
  return rows
    .map((row, index) => ({ row, index }))
    .filter(({ index }) => !aliasIndexes.has(index) || index === keep.index)
    .map(({ row, index }) =>
      index === keep.index
        ? {
            ...row,
            sourceRefs,
          }
        : row,
    );
}

export function normalizeProjectBoundaryMilestones(proposal) {
  const next = structuredClone(proposal || {});
  const boundaries = [
    {
      key: "start",
      date: boundaryDate(next.project?.startDate),
      name: "Project commencement",
      sourceRefs: next.project?.startDate?.sourceRefs || [],
    },
    {
      key: "end",
      date: boundaryDate(next.project?.endDate),
      name: "Project completion",
      sourceRefs: next.project?.endDate?.sourceRefs || [],
    },
  ];
  next.events ||= [];
  next.obligations ||= [];
  next.planItems ||= [];
  for (const boundary of boundaries) {
    if (!boundary.date) continue;
    const pattern = boundaryPatterns[boundary.key];
    next.events = mergeBoundaryAliases(next.events, boundary.date, pattern);
    next.planItems = mergeBoundaryAliases(
      next.planItems,
      boundary.date,
      pattern,
    );
    next.obligations = mergeBoundaryObligations(
      next.obligations,
      boundary.date,
      boundary.key,
      boundary.sourceRefs,
    );
    const hasMilestone = next.planItems.some(
      (item) =>
        item.kind === "Milestone" &&
        dateOnly(item.startDate) === boundary.date &&
        pattern.test(String(item.name || "")),
    );
    if (!hasMilestone && boundary.sourceRefs.length) {
      next.planItems.push({
        id: `plan-boundary-${sha256(`${boundary.key}:${boundary.date}`).slice(0, 20)}`,
        name: boundary.name,
        description: `Contractual ${boundary.key} boundary for the supported project period.`,
        kind: "Milestone",
        workstream: "Project governance",
        phase: boundary.key === "start" ? "Mobilisation" : "Closure",
        ownerId: null,
        ownerRole: null,
        startDate: boundary.date,
        endDate: boundary.date,
        status: "Planned",
        progress: 0,
        dependencyIds: [],
        reportable: true,
        dateBasis: "EXACT",
        assertionType: "EXPLICIT",
        sourceRefs: boundary.sourceRefs,
        reviewStatus: "NOT_REQUIRED",
        weight: 1,
      });
    }
  }
  return next;
}

function planningActivitiesWithDeterministicControls(
  activities = [],
  sourceUnits = [],
) {
  const result = [...activities];
  const hasFinalReview = result.some((activity) =>
    /(?:final|impact).*(?:review|assessment)|(?:review|assessment).*final/i.test(
      activity.title || "",
    ),
  );
  if (hasFinalReview) return result;

  const candidates = sourceUnits
    .map((unit) => {
      const match = String(unit.text || "").match(
        /a final review of the project will be carried out to demonstrate impact\.?/i,
      );
      return match ? { unit, excerpt: match[0] } : null;
    })
    .filter(Boolean)
    .sort((left, right) => left.unit.text.length - right.unit.text.length);
  if (!candidates.length) return result;

  const { unit, excerpt } = candidates[0];
  result.push({
    activityKey: "final-project-impact-review",
    title: "Final Project Impact Review",
    workstream: "Project Management",
    planDisposition: "INCLUDE",
    description: "Review the completed project and demonstrate its impact.",
    kind: "CONTROL",
    phase: "Closure",
    deliveryStream: "Cross-cutting",
    ownerRole: null,
    plannedInstances: 1,
    recurrence: null,
    conditional: false,
    startDate: null,
    endDate: null,
    timingBasis: "HUMAN_REQUIRED",
    timingRationale:
      "The source requires the review but does not state its delivery dates.",
    dependsOnKeys: [],
    dependencyBasis: "NONE",
    dependencyRationale: "",
    deliverables: ["Final impact review"],
    kpis: [],
    evidenceRequirements: [],
    confidence: 1,
    sourceRefs: [sourceRef(unit, excerpt)],
  });
  return result;
}

export function repairProposalSourceRefs(value, sourceUnits = []) {
  if (!sourceUnits.length) return value;
  const unitById = new Map(sourceUnits.map((unit) => [unit._id, unit]));
  const normalized = (text) =>
    String(text || "")
      .replace(/\s+/g, " ")
      .trim();
  const repairRefs = (refs = []) => {
    const repaired = refs
      .map((reference) => {
        const excerpt = normalized(reference.excerpt);
        let unit = unitById.get(reference.sourceUnitId);
        if (
          !unit ||
          unit.assetId !== reference.assetId ||
          !normalized(unit.text).includes(excerpt)
        ) {
          unit = sourceUnits
            .filter(
              (candidate) =>
                candidate.assetId === reference.assetId &&
                normalized(candidate.text).includes(excerpt),
            )
            .sort(
              (left, right) =>
                Number(Boolean(left.duplicateOf)) -
                  Number(Boolean(right.duplicateOf)) ||
                String(left.text || "").length -
                  String(right.text || "").length,
            )[0];
        }
        return unit && excerpt ? sourceRef(unit, excerpt) : null;
      })
      .filter(Boolean);
    return [
      ...new Map(
        repaired.map((reference) => [
          `${reference.sourceUnitId}:${reference.excerptHash}`,
          reference,
        ]),
      ).values(),
    ];
  };
  const visit = (item) => {
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== "object") return item;
    return Object.fromEntries(
      Object.entries(item).map(([key, child]) => [
        key,
        key === "sourceRefs" && Array.isArray(child)
          ? repairRefs(child)
          : visit(child),
      ]),
    );
  };
  return visit(value);
}

export function mergePlanningUpgrade(
  proposal,
  activities = [],
  sourceUnits = [],
) {
  const projectValues = Object.fromEntries(
    Object.entries(proposal?.project || {}).map(([field, value]) => [
      field,
      value?.value ?? null,
    ]),
  );
  const rebuilt = buildContractProposal({
    project: projectValues,
    obligations: [],
    outputs: [],
    operationalActivities: planningActivitiesWithDeterministicControls(
      activities,
      sourceUnits,
    ),
  });
  return repairProposalSourceRefs(
    {
      ...proposal,
      planItems: rebuilt.planItems,
    },
    sourceUnits,
  );
}

const fieldLabels = {
  name: "project name",
  type: "project type",
  startDate: "project start date",
  endDate: "project end date",
  description: "project description",
  leadId: "project lead",
  managerId: "project manager",
  reportingToId: "reporting owner",
};

export function buildHumanQuestions(proposal, issues = []) {
  const questions = [];
  for (const [field, value] of Object.entries(proposal.project || {})) {
    if (!fieldLabels[field]) continue;
    if (!["MISSING", "CONFLICT"].includes(value?.status)) continue;
    questions.push({
      _id: `question-${field}`,
      field,
      prompt: `Confirm the ${fieldLabels[field] || field}`,
      reason:
        value.status === "CONFLICT"
          ? value.reviewNote ||
            "The source documents contain conflicting values"
          : value.reviewNote ||
            "No supported value was found in the processed source units",
      status: "OPEN",
      sourceRefs: value.sourceRefs || [],
    });
  }
  if (!(proposal.coverage || []).length)
    questions.push({
      _id: "question-coverage",
      field: "coverage",
      prompt: "Confirm the contract clause coverage",
      reason:
        "No reporting, delivery, finance or compliance clauses were confirmed",
      status: "OPEN",
      sourceRefs: [],
    });
  if (!(proposal.outputs || []).length)
    questions.push({
      _id: "question-outputs",
      field: "outputs",
      prompt: "Confirm the project output targets",
      reason:
        "No explicit output-target schedule was found; upload the referenced appendix or confirm that the project has no contractual output targets",
      status: "OPEN",
      sourceRefs: [],
    });
  for (const [index, item] of (proposal.planItems || []).entries()) {
    if (item.reviewStatus !== "REVIEW_REQUIRED") continue;
    questions.push({
      _id: `question-plan-${index}`,
      field: `planItems.${index}`,
      prompt: `Set or confirm the delivery dates for ${item.name}`,
      reason:
        item.timingRationale ||
        "The source supports the activity but does not provide a safe delivery window",
      status: "OPEN",
      sourceRefs: item.sourceRefs || [],
    });
  }
  for (const issue of issues.filter((item) => item.severity === "BLOCKER")) {
    if (questions.some((question) => question._id === `question-${issue.code}`))
      continue;
    questions.push({
      _id: `question-${issue.code}`,
      field: issue.path || issue.code,
      prompt: "Review an unsupported extraction",
      reason: issue.message || issue.code,
      status: "OPEN",
      sourceRefs: issue.sourceRefs || [],
    });
  }
  return questions;
}

export function buildFixturePipelineResult(name, sourceUnits) {
  const proposal = buildContractProposal({ project: { name } });
  const issues = [
    ...sourceUnits
      .filter((unit) => unit.quality !== "READABLE")
      .map((unit) => ({
        code: "UNREADABLE_SOURCE_UNIT",
        severity: "BLOCKER",
        message: `${unit.assetName} contains a source unit that could not be read`,
        sourceUnitId: unit._id,
        sourceRefs: [],
      })),
  ];
  return {
    proposal,
    profile: { mode: "LOCAL_FIXTURE", documents: [] },
    issues,
    questions: buildHumanQuestions(proposal, issues),
    receipts: [],
    processedUnitIds: sourceUnits.map((unit) => unit._id),
  };
}

export function createAgentReceipt({
  importId,
  specialist,
  modelId,
  promptVersion,
  sourceUnits,
  usage,
  startedAt,
  completedAt,
  status = "COMPLETED",
}) {
  return {
    _id: `agent-${randomUUID()}`,
    importId,
    specialist,
    modelId,
    promptVersion,
    pipelineVersion: CONTRACT_PIPELINE_VERSION,
    sourceUnitIds: sourceUnits.map((unit) => unit._id),
    sourceUnitHashes: sourceUnits.map((unit) => unit.textHash),
    inputCharacters: sourceUnits.reduce(
      (total, unit) => total + Number(unit.charCount || 0),
      0,
    ),
    usage: usage || null,
    status,
    startedAt,
    completedAt,
    latencyMs: Math.max(0, new Date(completedAt) - new Date(startedAt)),
  };
}

function normalizedKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

const reconciliationDocumentAuthority = Object.freeze({
  EXECUTED_CONTRACT: 100,
  SIGNED_VARIATION: 90,
  AWARD_LETTER: 80,
  SCHEDULE: 70,
  APPLICATION: 60,
  REPORTING_TEMPLATE: 50,
  SUPPORTING_DOCUMENT: 40,
});

function documentAuthorityByAsset(documents = []) {
  const authorityByAsset = new Map();
  for (const document of documents) {
    const authority =
      reconciliationDocumentAuthority[document.documentType] || 0;
    authorityByAsset.set(
      document.assetId,
      Math.max(authority, authorityByAsset.get(document.assetId) || 0),
    );
  }
  return authorityByAsset;
}

function sourceTextByAsset(sourceUnits = []) {
  const unitsByAsset = new Map();
  for (const unit of sourceUnits) {
    const units = unitsByAsset.get(unit.assetId) || [];
    units.push(unit);
    unitsByAsset.set(unit.assetId, units);
  }
  return new Map(
    [...unitsByAsset].map(([assetId, units]) => [
      assetId,
      [...units]
        .sort(
          (left, right) =>
            Number(left.sequence || 0) - Number(right.sequence || 0),
        )
        .map((unit) => unit.text || "")
        .join("\n")
        .slice(0, 20_000),
    ]),
  );
}

function upstreamProgrammeAssets(sourceUnits = []) {
  return new Set(
    [...sourceTextByAsset(sourceUnits)]
      .filter(([, text]) => {
        const opening = text.slice(0, 5_000);
        const authorityIndex = opening.search(
          /\beast midlands combined county authority\b/i,
        );
        const medilinkIndex = opening.search(/\bmed(?:i)?link midlands\b/i);
        return (
          authorityIndex >= 0 &&
          /\bnottingham city council\b/i.test(opening) &&
          /\bgrant funding agreement\b/i.test(opening) &&
          (medilinkIndex < 0 || authorityIndex < medilinkIndex)
        );
      })
      .map(([assetId]) => assetId),
  );
}

function recipientAgreementAssets(sourceUnits = []) {
  return new Set(
    [...sourceTextByAsset(sourceUnits)]
      .filter(([, text]) => {
        const opening = text.slice(0, 5_000);
        const medilinkIndex = opening.search(/\bmed(?:i)?link midlands\b/i);
        const authorityIndex = opening.search(
          /\beast midlands combined county authority\b/i,
        );
        return (
          /\bgrant funding agreement\b/i.test(opening) &&
          /\bnottingham city council\b/i.test(opening) &&
          medilinkIndex >= 0 &&
          /\bthe recipient\b/i.test(opening) &&
          (authorityIndex < 0 || medilinkIndex < authorityIndex) &&
          !/\binformation sharing agreement\b|\bapplication for grant funding\b|\bopen call\b/i.test(
            opening,
          )
        );
      })
      .map(([assetId]) => assetId),
  );
}

function documentByAsset(documents = []) {
  const result = new Map();
  for (const document of [...documents].sort(
    (left, right) =>
      (reconciliationDocumentAuthority[right.documentType] || 0) -
      (reconciliationDocumentAuthority[left.documentType] || 0),
  ))
    if (!result.has(document.assetId)) result.set(document.assetId, document);
  return result;
}

function evidenceAuthority(value, authorityByAsset) {
  return Math.max(
    0,
    ...(value?.sourceRefs || []).map(
      (reference) => authorityByAsset.get(reference.assetId) || 0,
    ),
  );
}

function highestAuthorityRows(rows = [], authorityByAsset) {
  if (!rows.length || !authorityByAsset.size) return rows;
  const highest = Math.max(
    0,
    ...rows.map((row) => evidenceAuthority(row, authorityByAsset)),
  );
  return highest
    ? rows.filter((row) => evidenceAuthority(row, authorityByAsset) === highest)
    : rows;
}

function highestAuthorityFactsByField(
  facts = [],
  authorityByAsset,
  fields = new Set(),
) {
  if (!authorityByAsset.size) return facts;
  const highestByField = new Map();
  for (const fact of facts) {
    if (!fields.has(fact.field)) continue;
    highestByField.set(
      fact.field,
      Math.max(
        highestByField.get(fact.field) || 0,
        evidenceAuthority(fact, authorityByAsset),
      ),
    );
  }
  return facts.filter((fact) => {
    if (!fields.has(fact.field)) return true;
    const highest = highestByField.get(fact.field) || 0;
    return !highest || evidenceAuthority(fact, authorityByAsset) === highest;
  });
}

function lotScope(value) {
  const match = String(value || "").match(/\blot[\s_-]*([1-9]\d*)\b/i);
  return match ? `LOT_${Number(match[1])}` : null;
}

function awardedLotScope(facts = [], documents = [], authorityByAsset) {
  const candidates = [
    ...facts
      .filter((fact) => fact.field === "name")
      .sort(
        (left, right) =>
          evidenceAuthority(right, authorityByAsset) -
            evidenceAuthority(left, authorityByAsset) ||
          Number(right.confidence || 0) - Number(left.confidence || 0),
      )
      .map((fact) => fact.value),
    ...[...documents]
      .sort(
        (left, right) =>
          (reconciliationDocumentAuthority[right.documentType] || 0) -
          (reconciliationDocumentAuthority[left.documentType] || 0),
      )
      .map((document) => document.title),
  ];
  return candidates.map(lotScope).find(Boolean) || null;
}

function rowMatchesAwardedScope(row, awardedLot, unitById) {
  if (!awardedLot) return true;
  const explicitRowLot = lotScope(
    `${row.code || ""} ${row.name || ""} ${row.title || ""} ${row.workstream || ""}`,
  );
  if (explicitRowLot) return explicitRowLot === awardedLot;
  const citedScopes = (row.sourceRefs || [])
    .map((reference) => unitById.get(reference.sourceUnitId)?.scopeTag)
    .filter(Boolean);
  return (
    !citedScopes.length || citedScopes.some((scope) => scope === awardedLot)
  );
}

function sourceContextForFact(fact, unitsByAsset, unitById) {
  const contexts = [];
  for (const reference of fact.sourceRefs || []) {
    const cited = unitById.get(reference.sourceUnitId);
    if (!cited) continue;
    const units = unitsByAsset.get(cited.assetId) || [];
    const index = units.findIndex((unit) => unit._id === cited._id);
    const window = units.slice(Math.max(0, index - 3), index + 2);
    let party = null;
    for (let cursor = index; cursor >= Math.max(0, index - 4); cursor -= 1) {
      const text = String(units[cursor]?.text || "");
      if (
        /\bfor\s+nottingham city council\b|\bfunder\s+contact\b/i.test(text)
      ) {
        party = "FUNDER";
        break;
      }
      if (
        /\bfor\s+medilink midlands(?:\s+limited|\s+ltd)?\b|\bgrant recipient\b/i.test(
          text,
        )
      ) {
        party = "RECIPIENT";
        break;
      }
    }
    contexts.push({
      party,
      text: `${window.map((unit) => unit.text).join("\n")}\n${reference.excerpt || ""}`,
    });
  }
  return contexts;
}

function supportedPersonFact(fact, sourceUnits, unitsByAsset, unitById) {
  if (!sourceUnits.length) return true;
  const contexts = sourceContextForFact(fact, unitsByAsset, unitById);
  if (!contexts.length) return true;
  return contexts.some(({ party, text }) => {
    if (party === "FUNDER") return false;
    if (fact.field === "reportingToName")
      return /\b(?:reports?|reporting|accountable)\s+to\b|\bline manager\b/i.test(
        text,
      );
    if (fact.field === "managerName")
      return /\b(?:project|delivery|programme)\s+manager\b|\bkey person responsible\b/i.test(
        text,
      );
    if (fact.field === "leadName")
      return /\bproject\s+lead\b|\bkey person responsible\b|\boverall responsibility for (?:the )?project\b/i.test(
        text,
      );
    return true;
  });
}

function supportedRoleFact(fact, sourceUnits, unitsByAsset, unitById) {
  if (!sourceUnits.length) return true;
  const contexts = sourceContextForFact(fact, unitsByAsset, unitById);
  if (!contexts.length) return true;
  return contexts.some(({ party, text }) => {
    if (party === "FUNDER") return false;
    if (fact.field === "managerRole")
      return /\bproject\s+manager\b|\bkey person responsible\b/i.test(text);
    if (fact.field === "reportingLine")
      return /\b(?:reports?|reporting|accountable)\s+to\b|\bmanagement team\b|\bgoverned by (?:the )?board\b/i.test(
        text,
      );
    return true;
  });
}

const nonOperationalPlanPattern =
  /\b(?:subsidy control|public contracts regulations|procurement|environmental policy|recycled products?|freedom of information|foia|eir|data protection|information sharing|personal data|subject access|rectification|erasure|data minimisation|anonymis|information security|security breach|secure storage|electronic exchange|password management|lockable storage|transport paper files?|notice of audit|audit compliance|access and cooperation for audit|costs? for audit|record retention|return unspent monies|other project funding|third-party funding|repay incorrect grant|financial accounts and records|provide annual accounts|record match funding|project publications?|publication consent|acknowledge uk(?:spf| government)? support|promotional activit|promotional requests?|remedial action plan|notify of non-compliance|ensure robust processes)\b/i;

function supportedPlanningRow(
  row,
  awardedLot,
  unitById,
  sourceDocumentByAsset,
) {
  if (!rowMatchesAwardedScope(row, awardedLot, unitById)) return false;
  const references = row.sourceRefs || [];
  const citedDocuments = references
    .map((reference) => sourceDocumentByAsset.get(reference.assetId))
    .filter(Boolean);
  if (
    citedDocuments.length &&
    citedDocuments.every(
      (document) =>
        ["SUPPORTING_DOCUMENT", "REPORTING_TEMPLATE"].includes(
          document.documentType,
        ) ||
        /\binformation sharing agreement\b|\bmonitoring\s*(?:&|and)\s*evaluation guidance\b/i.test(
          String(document.title || ""),
        ),
    )
  )
    return false;
  const context = [
    row.title,
    row.name,
    row.workstream,
    row.description,
    ...references.map((reference) => reference.excerpt),
  ]
    .filter(Boolean)
    .join(" ");
  return !nonOperationalPlanPattern.test(context);
}

function mergeSourceRefs(...groups) {
  const refs = groups.flat().filter(Boolean);
  return [
    ...new Map(
      refs.map((ref) => [
        `${ref.sourceUnitId}:${ref.excerptHash || ref.excerpt}`,
        ref,
      ]),
    ).values(),
  ];
}

function mergeRows(rows, identity) {
  const merged = new Map();
  for (const row of rows || []) {
    const key = identity(row);
    if (!key) continue;
    const current = merged.get(key);
    if (!current) {
      merged.set(key, structuredClone(row));
      continue;
    }
    current.sourceRefs = mergeSourceRefs(current.sourceRefs, row.sourceRefs);
    current.evidenceRequirements = [
      ...new Set([
        ...(current.evidenceRequirements || []),
        ...(row.evidenceRequirements || []),
      ]),
    ];
    for (const field of [
      "description",
      "targetValue",
      "targetUnit",
      "participantTarget",
      "startDate",
      "endDate",
      "reportingPeriod",
      "code",
    ]) {
      if (current[field] == null || current[field] === "")
        current[field] = row[field] ?? current[field];
    }
  }
  return [...merged.values()];
}

function reconcileFinance(candidates = []) {
  if (!candidates.length) return { finance: null, issues: [] };
  const fields = [
    "contractValue",
    "approvedBudget",
    "currency",
    "matchFunding",
  ];
  const finance = {
    sourceRefs: mergeSourceRefs(...candidates.map((item) => item.sourceRefs)),
  };
  const issues = [];
  for (const field of fields) {
    const values = candidates
      .map((candidate) => candidate[field])
      .filter((value) => value !== null && value !== undefined && value !== "");
    const distinct = [...new Set(values.map((value) => String(value)))];
    finance[field] = values[0] ?? null;
    if (distinct.length > 1)
      issues.push({
        code: "FINANCE_CONFLICT",
        severity: "BLOCKER",
        path: `finance.${field}`,
        message: `Conflicting ${field} values were extracted: ${distinct.join("; ")}`,
        sourceRefs: finance.sourceRefs,
      });
  }
  return { finance, issues };
}

function attachSchedules(obligations, scheduleItems = []) {
  const result = obligations.map((item) => ({ ...item, scheduledEvents: [] }));
  for (const item of scheduleItems) {
    const linkedTitle = normalizedKey(item.obligationTitle || item.title);
    let obligation = result.find(
      (candidate) => normalizedKey(candidate.title) === linkedTitle,
    );
    if (!obligation) {
      obligation = {
        type: item.kind === "EVENT" ? "EVENT" : "MILESTONE",
        title: item.obligationTitle || item.title,
        description: "",
        targetValue: null,
        targetUnit: null,
        participantTarget: null,
        startDate: item.startDate,
        endDate: item.endDate,
        evidenceRequirements: [],
        scheduledEvents: [],
        sourceRefs: item.sourceRefs || [],
      };
      result.push(obligation);
    } else {
      obligation.sourceRefs = mergeSourceRefs(
        obligation.sourceRefs,
        item.sourceRefs,
      );
      obligation.startDate ||= item.startDate;
      obligation.endDate ||= item.endDate;
    }
    if (item.kind === "EVENT" && item.startDate) {
      obligation.type = "EVENT";
      obligation.scheduledEvents.push({
        name: item.title,
        startDate: item.startDate,
        endDate: item.endDate,
        venue: item.venue,
        sourceRefs: item.sourceRefs || [],
      });
    }
  }
  return result;
}

function validDate(value) {
  if (value == null || value === "") return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

const monthNumbers = Object.freeze({
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
});
const writtenDate =
  "(\\d{1,2})(?:st|nd|rd|th)?\\s+(January|February|March|April|May|June|July|August|September|October|November|December)\\s+(\\d{4})";
const deterministicDatePatterns = Object.freeze({
  startDate: [
    new RegExp(
      `\\b(?:begin|commence|commences|commencing|start|starts|starting)\\s+(?:the\\s+)?(?:project\\s+)?(?:delivery\\s+)?(?:on|from)\\s+${writtenDate}`,
      "i",
    ),
    new RegExp(
      `\\b(?:project|programme)\\s+start(?:ing)?\\s+date\\s*[:\\-]?\\s*${writtenDate}`,
      "i",
    ),
  ],
  endDate: [
    new RegExp(
      `\\b(?:project|programme)s?[^.!?]{0,100}\\b(?:complete|completed|completion|end|ends|ending|finish|finished)\\b[^.!?]{0,100}\\b(?:by|on)\\s+${writtenDate}`,
      "i",
    ),
    new RegExp(
      `\\b(?:project|programme)\\s+end(?:ing)?\\s+date\\s*[:\\-]?\\s*${writtenDate}`,
      "i",
    ),
  ],
});

function isoWrittenDate([dayValue, monthValue, year]) {
  const day = String(Number(dayValue)).padStart(2, "0");
  const month = monthNumbers[String(monthValue).toLowerCase()];
  const value = `${year}-${month}-${day}`;
  return validDate(value) ? value : null;
}

function exactExcerpt(text, index, length) {
  const value = String(text || "");
  if (value.length <= 500) return value;
  const start = Math.max(0, index - 120);
  return value.slice(start, Math.min(value.length, start + 500));
}

function sourceRef(unit, excerpt) {
  return {
    sourceUnitId: unit._id,
    assetId: unit.assetId,
    locatorType: unit.locatorType,
    page: unit.page ?? null,
    paragraph: unit.paragraph ?? null,
    table: unit.table ?? null,
    section: unit.section ?? null,
    range: unit.range ?? null,
    excerpt,
    excerptHash: sha256(excerpt),
  };
}

export function extractDeterministicProjectFacts(sourceUnits = []) {
  const facts = [];
  const seen = new Set();
  for (const unit of sourceUnits.filter((item) => !item.duplicateOf)) {
    const text = String(unit.text || "");
    for (const [field, patterns] of Object.entries(deterministicDatePatterns)) {
      for (const pattern of patterns) {
        const match = pattern.exec(text);
        if (!match) continue;
        const value = isoWrittenDate(match.slice(-3));
        const key = `${field}:${value}:${unit.assetId}`;
        if (!value || seen.has(key)) break;
        seen.add(key);
        const excerpt = exactExcerpt(text, match.index, match[0].length);
        facts.push({
          field,
          value,
          confidence: 1,
          producer: "deterministic-date-rule",
          sourceRefs: [sourceRef(unit, excerpt)],
        });
        break;
      }
    }
  }
  return facts;
}

export function reconcileSpecialistResults(
  results = {},
  users = [],
  sourceUnits = [],
) {
  const upstreamAssetIds = upstreamProgrammeAssets(sourceUnits);
  const recipientAgreementAssetIds = recipientAgreementAssets(sourceUnits);
  const projectDocuments = (results.project?.documents || []).map((document) =>
    recipientAgreementAssetIds.has(document.assetId)
      ? {
          ...document,
          documentType: "EXECUTED_CONTRACT",
          reason:
            "Recipient agreement identified as the governing awarded-project contract",
        }
      : upstreamAssetIds.has(document.assetId)
        ? {
            ...document,
            documentType: "SUPPORTING_DOCUMENT",
            reason:
              "Upstream funding agreement between the programme authority and council; not the recipient award",
          }
        : document,
  );
  const authorityByAsset = documentAuthorityByAsset(projectDocuments);
  const sourceDocumentByAsset = documentByAsset(projectDocuments);
  const unitById = new Map(sourceUnits.map((unit) => [unit._id, unit]));
  const unitsByAsset = new Map();
  for (const unit of sourceUnits) {
    const assetUnits = unitsByAsset.get(unit.assetId) || [];
    assetUnits.push(unit);
    unitsByAsset.set(unit.assetId, assetUnits);
  }
  for (const assetUnits of unitsByAsset.values())
    assetUnits.sort(
      (left, right) => Number(left.sequence || 0) - Number(right.sequence || 0),
    );
  const userByName = new Map(
    users.map((user) => [normalizedKey(user.name), user._id]),
  );
  const personFieldMap = {
    leadName: "leadId",
    managerName: "managerId",
    reportingToName: "reportingToId",
  };
  const issues = [];
  const applicationDocuments = projectDocuments.filter(
    (document) => document.documentType === "APPLICATION",
  );
  const genericApplicationNameFacts = applicationDocuments.length
    ? (results.project?.facts || []).filter(
        (fact) =>
          fact.field === "name" &&
          /\b(?:open call|application form|grant application)\b/i.test(
            String(fact.value || ""),
          ),
      )
    : [];
  for (const fact of genericApplicationNameFacts)
    issues.push({
      code: "GENERIC_APPLICATION_TITLE",
      severity: "REVIEW_REQUIRED",
      path: "project.name",
      message:
        "The application or open-call title is not evidence of the project's own name",
      sourceRefs: fact.sourceRefs || [],
    });
  const authorityFilteredFacts = highestAuthorityFactsByField(
    (results.project?.facts || []).filter(
      (fact) => !genericApplicationNameFacts.includes(fact),
    ),
    authorityByAsset,
    new Set(["name", "type", "startDate", "endDate", "description"]),
  );
  const personFacts = authorityFilteredFacts.filter(
    (fact) =>
      personFieldMap[fact.field] &&
      supportedPersonFact(fact, sourceUnits, unitsByAsset, unitById),
  );
  const supportedPersonFacts = new Set(personFacts);
  const supportedFacts = authorityFilteredFacts.filter(
    (fact) =>
      (!personFieldMap[fact.field] || supportedPersonFacts.has(fact)) &&
      (!["managerRole", "reportingLine"].includes(fact.field) ||
        supportedRoleFact(fact, sourceUnits, unitsByAsset, unitById)),
  );
  const projectFacts = supportedFacts.map((fact) => {
    const mappedField = personFieldMap[fact.field] || fact.field;
    if (!personFieldMap[fact.field]) return { ...fact, field: mappedField };
    const userId = userByName.get(normalizedKey(fact.value)) || null;
    if (fact.value && !userId)
      issues.push({
        code: "PERSON_NOT_FOUND",
        severity: "REVIEW_REQUIRED",
        path: `project.${mappedField}`,
        message: `${fact.value} is named in the contract but is not a CRM user`,
        sourceRefs: fact.sourceRefs || [],
      });
    return { ...fact, field: mappedField, value: userId };
  });
  const project = resolveProjectFacts(projectFacts);
  for (const targetField of Object.values(personFieldMap)) {
    project[targetField].extractedValue = null;
    project[targetField].resolution = null;
  }
  for (const [sourceField, targetField] of Object.entries(personFieldMap)) {
    const candidates = personFacts
      .filter((fact) => fact.field === sourceField && fact.value)
      .sort(
        (left, right) =>
          Number(right.confidence || 0) - Number(left.confidence || 0),
      );
    if (!candidates.length) continue;
    const selected = candidates[0];
    const names = [
      ...new Set(candidates.map((fact) => String(fact.value).trim())),
    ];
    const matchedUserId = userByName.get(normalizedKey(selected.value)) || null;
    project[targetField].extractedValue = selected.value;
    project[targetField].resolution = matchedUserId
      ? "CRM_USER_MATCHED"
      : "CRM_USER_NOT_FOUND";
    if (!matchedUserId) {
      project[targetField].sourceRefs = selected.sourceRefs || [];
      project[targetField].compositeConfidence = buildCompositeConfidence({
        modelConfidence: selected.confidence,
        hasSource: Boolean(selected.sourceRefs?.length),
        passesAgree: candidates.length > 1 && names.length === 1,
        deterministicValid: true,
      });
      project[targetField].reviewNote =
        `${selected.value} is named in the document but must be linked to a CRM user`;
      if (names.length > 1) {
        project[targetField].status = "CONFLICT";
        project[targetField].reviewNote =
          `The document contains conflicting names: ${names.join("; ")}`;
      }
    }
  }
  if (!project.managerId.value && project.managerRole?.value) {
    project.managerId.extractedValue = project.managerRole.value;
    project.managerId.resolution = "ROLE_ONLY";
    project.managerId.sourceRefs = project.managerRole.sourceRefs || [];
    project.managerId.compositeConfidence =
      project.managerRole.compositeConfidence;
    project.managerId.reviewNote = `${project.managerRole.value} is the stated project-manager role, but no individual is named`;
  }
  if (!project.reportingToId.value && project.reportingLine?.value) {
    project.reportingToId.extractedValue = project.reportingLine.value;
    project.reportingToId.resolution = "OVERSIGHT_ONLY";
    project.reportingToId.sourceRefs = project.reportingLine.sourceRefs || [];
    project.reportingToId.compositeConfidence =
      project.reportingLine.compositeConfidence;
    project.reportingToId.reviewNote = `The document states this oversight structure but does not explicitly name a reporting owner: ${project.reportingLine.value}`;
  }
  const awardedLot = awardedLotScope(
    authorityFilteredFacts,
    projectDocuments,
    authorityByAsset,
  );
  const deliveryObligations = mergeRows(
    (results.delivery?.obligations || []).filter(
      (row) =>
        rowMatchesAwardedScope(row, awardedLot, unitById) &&
        !(
          row.sourceRefs?.length &&
          row.sourceRefs.every((reference) =>
            upstreamAssetIds.has(reference.assetId),
          )
        ),
    ),
    (row) => `${row.type}:${normalizedKey(row.title)}`,
  );
  const scheduleItems = highestAuthorityRows(
    (results.schedule?.scheduleItems || []).filter((row) =>
      rowMatchesAwardedScope(row, awardedLot, unitById),
    ),
    authorityByAsset,
  );
  const obligations = attachSchedules(deliveryObligations, scheduleItems).map(
    (item) => ({
      type: item.type,
      title: item.title,
      description: item.description || "",
      target:
        item.targetValue == null
          ? null
          : {
              value: item.targetValue,
              unit: item.targetUnit,
              participantTarget: item.participantTarget,
            },
      startDate: item.startDate,
      endDate: item.endDate,
      evidenceRequirements: item.evidenceRequirements || [],
      scheduledEvents: item.scheduledEvents || [],
      sourceRefs: item.sourceRefs || [],
    }),
  );
  const outputs = mergeRows(
    highestAuthorityRows(
      (results.delivery?.outputs || []).filter((row) =>
        rowMatchesAwardedScope(row, awardedLot, unitById),
      ),
      authorityByAsset,
    ),
    (row) => `${normalizedKey(row.code)}:${normalizedKey(row.name)}`,
  );
  const { finance, issues: financeIssues } = reconcileFinance(
    results.finance?.financeCandidates,
  );
  issues.push(...financeIssues);
  const coverage = mergeRows(results.reporting?.coverage || [], (row) =>
    normalizedKey(row.clause),
  );
  const proposal = repairProposalSourceRefs(
    buildContractProposal({
      project: Object.fromEntries(
        Object.entries(project).map(([key, field]) => [
          key,
          field?.value ?? null,
        ]),
      ),
      obligations,
      outputs,
      operationalActivities: planningActivitiesWithDeterministicControls(
        (results.planning?.activities || []).filter((row) =>
          supportedPlanningRow(
            row,
            awardedLot,
            unitById,
            sourceDocumentByAsset,
          ),
        ),
        sourceUnits,
      ),
      reporting: { modules: results.reporting?.reportingModules || [] },
      finance,
      coverage,
    }),
    sourceUnits,
  );
  proposal.project = repairProposalSourceRefs(project, sourceUnits);
  const boundaryNormalized = normalizeProjectBoundaryMilestones(proposal);
  proposal.events = boundaryNormalized.events;
  proposal.obligations = boundaryNormalized.obligations;
  proposal.planItems = boundaryNormalized.planItems;

  for (const [field, value] of Object.entries(project)) {
    if (!validDate(value.value) && ["startDate", "endDate"].includes(field)) {
      value.status = "CONFLICT";
      value.reviewNote =
        "The source did not provide an unambiguous full YYYY-MM-DD date";
      issues.push({
        code: "INVALID_PROJECT_DATE_FORMAT",
        severity: "BLOCKER",
        path: `project.${field}`,
        message: `${field} is not an unambiguous full date`,
        sourceRefs: value.sourceRefs || [],
      });
    }
  }
  if (
    project.startDate?.value &&
    project.endDate?.value &&
    validDate(project.startDate.value) &&
    validDate(project.endDate.value) &&
    new Date(project.endDate.value) < new Date(project.startDate.value)
  )
    issues.push({
      code: "INVALID_DATE_ORDER",
      severity: "BLOCKER",
      path: "project.endDate",
      message: "The project end date is before the start date",
      sourceRefs: mergeSourceRefs(
        project.startDate.sourceRefs,
        project.endDate.sourceRefs,
      ),
    });

  const documents = orderDocumentPackage(
    mergeRows(projectDocuments, (row) => row.assetId).map((document) => ({
      ...document,
      id: document.assetId,
      ...(document.documentType === "APPLICATION" && document.effectiveDate
        ? {
            applicationSignedDate: document.effectiveDate,
            effectiveDate: null,
          }
        : {}),
    })),
  );
  return {
    proposal,
    profile: {
      ...(results.project?.documentProfile || {}),
      documents,
      workbookFindings: results.finance?.workbookFindings || [],
      planningOpenQuestions: results.planning?.openQuestions || [],
    },
    issues,
  };
}

function accountingIssues(manifest, units) {
  const issues = [];
  for (const item of manifest.assetAccounting || []) {
    if (!item.complete)
      issues.push({
        code: item.unreadableEmbeddedObjectCount
          ? "UNREADABLE_EMBEDDED_SOURCE"
          : "INCOMPLETE_SOURCE_ACCOUNTING",
        severity: "BLOCKER",
        path: `asset.${item.assetId}`,
        message: item.unreadableEmbeddedObjectCount
          ? `${item.assetName || item.assetId} contains ${item.unreadableEmbeddedObjectCount} embedded object${item.unreadableEmbeddedObjectCount === 1 ? "" : "s"} that could not be read; upload those sources separately before approving a complete operational plan`
          : `${item.assetName || item.assetId} exceeded a parser safety limit; the omitted content requires review`,
        sourceRefs: [],
      });
  }
  for (const unit of units.filter((item) => item.quality !== "READABLE"))
    issues.push({
      code: "UNREADABLE_SOURCE_UNIT",
      severity: "BLOCKER",
      path: `sourceUnit.${unit._id}`,
      message: `${unit.assetName} contains an unreadable or truncated source unit`,
      sourceUnitId: unit._id,
      sourceRefs: [],
    });
  return issues;
}

export function detectSourceWordingIssues(units = []) {
  return units.flatMap((unit) => {
    const match = String(unit.text || "").match(
      /submit all evidence[^.]{0,180}?later than the 5th working day[^.]*/i,
    );
    if (!match) return [];
    return [
      {
        code: "AMBIGUOUS_SOURCE_WORDING",
        severity: "REVIEW_REQUIRED",
        path: `sourceUnit.${unit._id}`,
        message:
          'The source says evidence must be submitted "later than the 5th working day". This may be a drafting error, but the system has not corrected it; confirm the intended deadline with the funder.',
        sourceRefs: [sourceRef(unit, match[0])],
      },
    ];
  });
}

async function persistRun(db, run) {
  run.updatedAt = new Date();
  await db
    .collection("contractProcessingRuns")
    .replaceOne({ _id: run._id }, run, { upsert: true });
}

async function updateStage(db, run, stageId, status, detail = null) {
  const index = run.stages.findIndex((stage) => stage.id === stageId);
  if (index < 0) return;
  const now = new Date();
  const stage = run.stages[index];
  stage.status = status;
  stage.detail = detail;
  if (status === "RUNNING" && !stage.startedAt) stage.startedAt = now;
  if (["COMPLETED", "FAILED", "SKIPPED"].includes(status)) {
    stage.startedAt ||= now;
    stage.completedAt = now;
  }
  const currentIndex = run.stages.findIndex(
    (candidate) => candidate.id === run.currentStage,
  );
  if (status === "FAILED" || index >= currentIndex) run.currentStage = stageId;
  const nextProgress =
    status === "COMPLETED" || status === "SKIPPED"
      ? Math.round(((index + 1) / run.stages.length) * 100)
      : Math.round((index / run.stages.length) * 100);
  run.progress = Math.max(Number(run.progress || 0), nextProgress);
  await persistRun(db, run);
}

export async function runContractAgentPipeline(
  db,
  importId,
  { processor = contractProcessor(), fixture = null, specialistInvoke } = {},
) {
  const importRecord = await db
    .collection("contractImports")
    .findOne({ _id: importId, archived: { $ne: true } });
  if (!importRecord) throw new Error("Contract import not found");
  const assets = await db
    .collection("assets")
    .find({
      _id: { $in: importRecord.assetIds || [] },
      quarantineStatus: "CLEAN",
    })
    .toArray();
  if (assets.length !== importRecord.assetIds?.length)
    throw new Error("All contract assets must be clean before extraction");
  const run = createProcessingRun({
    importId,
    version: importRecord.version,
    processor,
    assetCount: assets.length,
  });
  await persistRun(db, run);

  try {
    await updateStage(
      db,
      run,
      "ingest",
      "RUNNING",
      "Reading private source files",
    );
    const parsedDocuments = [];
    for (const asset of assets) parsedDocuments.push(await parseAsset(asset));
    const allParsedDocuments = flattenParsedDocuments(parsedDocuments);
    const embeddedAssets = embeddedAssetsFromParsedDocuments(parsedDocuments);
    const sourceAssets = [...assets, ...embeddedAssets];
    await updateStage(
      db,
      run,
      "ingest",
      "COMPLETED",
      `${assets.length} uploaded source file${assets.length === 1 ? "" : "s"} read${embeddedAssets.length ? ` with ${embeddedAssets.length} embedded Office source${embeddedAssets.length === 1 ? "" : "s"}` : ""}`,
    );

    await updateStage(
      db,
      run,
      "classify",
      "RUNNING",
      "Creating source-unit manifest",
    );
    const built = buildSourceManifest(
      importId,
      allParsedDocuments,
      sourceAssets,
    );
    const units = routeSourceUnits(built.units);
    const manifest = built.manifest;
    manifest.duplicateUnitCount = units.filter(
      (unit) => unit.duplicateOf,
    ).length;
    manifest.analysisUnitCount = units.length - manifest.duplicateUnitCount;
    if (units.length) {
      await db.collection("contractSourceUnits").bulkWrite(
        units.map((unit) => ({
          replaceOne: {
            filter: { _id: unit._id },
            replacement: unit,
            upsert: true,
          },
        })),
      );
    }
    await db
      .collection("contractSourceManifests")
      .replaceOne({ _id: manifest._id }, manifest, { upsert: true });
    await updateStage(
      db,
      run,
      "classify",
      "COMPLETED",
      `${units.length} source unit${units.length === 1 ? "" : "s"} routed with ${manifest.complete ? "complete" : "incomplete"} accounting`,
    );

    let pipelineResult;
    if (processor === "fixture") {
      for (const stageId of [
        "project",
        "delivery",
        "schedule",
        "planning",
        "finance",
        "reporting",
      ])
        await updateStage(
          db,
          run,
          stageId,
          "SKIPPED",
          "Local fixture processor; no LLM call",
        );
      pipelineResult = buildFixturePipelineResult(
        fixture?.project?.name || importRecord.name,
        units,
      );
    } else if (processor === "gemini") {
      const { runGeminiSpecialists } =
        await import("./gemini-specialist-agents.mjs");
      let progressWrite = Promise.resolve();
      const enqueueProgressWrite = (operation) => {
        const write = progressWrite.then(operation);
        progressWrite = write.catch(() => {});
        return write;
      };
      const specialistResult = await runGeminiSpecialists({
        importId,
        sourceUnits: units,
        invoke: specialistInvoke,
        onSpecialistProgress: (stageId, update) =>
          enqueueProgressWrite(() =>
            updateStage(db, run, stageId, update.status, update.detail),
          ),
        onBatchComplete: (update) =>
          enqueueProgressWrite(async () => {
            manifest.processedUnitCount = Math.max(
              Number(manifest.processedUnitCount || 0),
              Number(update.processedUnitCount || 0),
            );
            manifest.updatedAt = new Date();
            await Promise.all([
              db
                .collection("contractSourceManifests")
                .replaceOne({ _id: manifest._id }, manifest, { upsert: true }),
              db
                .collection("agentRuns")
                .replaceOne({ _id: update.receipt._id }, update.receipt, {
                  upsert: true,
                }),
            ]);
          }),
      });
      await progressWrite;
      specialistResult.results.project ||= {
        documentProfile: {},
        documents: [],
        facts: [],
      };
      specialistResult.results.project.facts = [
        ...(specialistResult.results.project.facts || []),
        ...extractDeterministicProjectFacts(units),
      ];
      if (specialistResult.results.planning?.activities?.length) {
        await updateStage(
          db,
          run,
          "planning",
          "RUNNING",
          "Reconciling delivery activities into one project plan",
        );
        const { runGeminiPlanningSynthesis } =
          await import("./gemini-specialist-agents.mjs");
        const synthesis = await runGeminiPlanningSynthesis({
          importId,
          results: specialistResult.results,
          sourceUnits: units,
          canonicalContext: buildCanonicalPlanningContext({
            results: specialistResult.results,
            sourceUnits: units,
          }),
          invoke: specialistInvoke,
        });
        specialistResult.results.planning = synthesis.result;
        specialistResult.receipts.push(...synthesis.receipts);
        await updateStage(
          db,
          run,
          "planning",
          "COMPLETED",
          `${synthesis.result.activities?.length || 0} source-backed activities proposed`,
        );
      }
      await updateStage(
        db,
        run,
        "reconcile",
        "RUNNING",
        "Resolving specialist outputs",
      );
      const users = await db.collection("users").find({}).toArray();
      const reconciled = reconcileSpecialistResults(
        specialistResult.results,
        users,
        units,
      );
      reconciled.proposal.contractControls = buildContractControls(
        units,
        reconciled.proposal.coverage,
      );
      reconciled.proposal.targetProfile = buildQuarterlyTargetProfile(units);
      reconciled.proposal.sourcePackage = {
        status: manifest.complete ? "COMPLETE" : "PARTIAL",
        uploadedAssetCount: manifest.uploadedAssetCount,
        embeddedAssetCount: manifest.embeddedAssetCount,
        unreadableEmbeddedObjectCount: manifest.unreadableEmbeddedObjectCount,
      };
      pipelineResult = {
        ...reconciled,
        receipts: specialistResult.receipts,
        processedUnitIds: specialistResult.processedUnitIds,
      };
    } else {
      throw new Error("Contract processing is disabled");
    }

    pipelineResult.proposal.contractControls ||= [];
    pipelineResult.proposal.targetProfile ||= [];
    pipelineResult.proposal.sourcePackage ||= {
      status: manifest.complete ? "COMPLETE" : "PARTIAL",
      uploadedAssetCount: manifest.uploadedAssetCount,
      embeddedAssetCount: manifest.embeddedAssetCount,
      unreadableEmbeddedObjectCount: manifest.unreadableEmbeddedObjectCount,
    };
    const defaultPlanOwnerId = importRecord.ownerId || importRecord.createdBy;
    pipelineResult.proposal.planItems = (
      pipelineResult.proposal.planItems || []
    ).map((item) => ({
      ...item,
      ownerId: item.ownerId || defaultPlanOwnerId,
    }));

    if (
      run.stages.find((stage) => stage.id === "reconcile")?.status !== "RUNNING"
    )
      await updateStage(
        db,
        run,
        "reconcile",
        "RUNNING",
        "Preparing deterministic proposal",
      );
    await updateStage(
      db,
      run,
      "reconcile",
      "COMPLETED",
      "Specialist outputs reconciled",
    );

    let independentReview = {
      verdict: processor === "fixture" ? "NOT_RUN" : "UNAVAILABLE",
      summary:
        processor === "fixture"
          ? "Independent model review is not run for fixture imports."
          : "Independent model review was unavailable; human review remains authoritative.",
      findings: [],
    };
    if (processor === "gemini") {
      await updateStage(
        db,
        run,
        "review",
        "RUNNING",
        "Checking the reconciled project specification independently",
      );
      const reviewInput = buildCanonicalContractProjectSpec({
        importId,
        proposalVersion: importRecord.version,
        proposal: pipelineResult.proposal,
        profile: pipelineResult.profile,
        sourceUnits: units,
        validationIssues: pipelineResult.issues || [],
        questions: [],
        review: null,
      });
      try {
        const { runGeminiPlanReview } =
          await import("./gemini-specialist-agents.mjs");
        const reviewResult = await runGeminiPlanReview({
          importId,
          canonicalSpec: reviewInput,
          sourceUnits: units,
          invoke: specialistInvoke,
        });
        independentReview = reviewResult.review;
        pipelineResult.receipts ||= [];
        pipelineResult.receipts.push(reviewResult.receipt);
        await updateStage(
          db,
          run,
          "review",
          "COMPLETED",
          independentReview.findings.length
            ? `${independentReview.findings.length} advisory finding${independentReview.findings.length === 1 ? "" : "s"} for human review`
            : "Independent source-grounding review passed",
        );
      } catch (error) {
        independentReview = {
          verdict: "UNAVAILABLE",
          summary:
            "Independent model review was unavailable; deterministic checks and human approval remain authoritative.",
          findings: [],
          errorCode: error?.code || "REVIEW_UNAVAILABLE",
        };
        await updateStage(
          db,
          run,
          "review",
          "COMPLETED",
          "Independent review unavailable; continuing with deterministic and human checks",
        );
      }
    } else {
      await updateStage(
        db,
        run,
        "review",
        "SKIPPED",
        "Local fixture processor; no independent model review",
      );
    }

    await updateStage(
      db,
      run,
      "verify",
      "RUNNING",
      "Checking citations and source accounting",
    );
    const issues = [
      ...(pipelineResult.issues || []),
      ...(independentReview.findings || []).map((finding) => ({
        code: finding.code || "INDEPENDENT_REVIEW_FINDING",
        severity: "REVIEW_REQUIRED",
        path: finding.path || "canonicalSpec",
        message: finding.message,
        category: finding.category,
        sourceRefs: finding.sourceRefs || [],
        origin: "INDEPENDENT_MODEL_REVIEW",
      })),
      ...accountingIssues(manifest, units),
      ...detectSourceWordingIssues(units),
      ...verifySourceBackedProposal(pipelineResult.proposal, units),
      ...validateProposalConsistency(pipelineResult.proposal),
    ];
    await updateStage(
      db,
      run,
      "verify",
      "COMPLETED",
      `${issues.length} validation issue${issues.length === 1 ? "" : "s"}`,
    );
    await updateStage(
      db,
      run,
      "human-review",
      "RUNNING",
      "Preparing review questions",
    );
    const questions = buildHumanQuestions(pipelineResult.proposal, issues);
    run.questions = questions;
    const processedUnitIds = new Set(pipelineResult.processedUnitIds || []);
    manifest.processedUnitCount = processedUnitIds.size;
    manifest.updatedAt = new Date();
    await db
      .collection("contractSourceManifests")
      .replaceOne({ _id: manifest._id }, manifest, { upsert: true });
    await updateStage(
      db,
      run,
      "human-review",
      "COMPLETED",
      questions.length
        ? `${questions.length} human decision${questions.length === 1 ? "" : "s"} required`
        : "Ready for human approval",
    );
    run.status = questions.length ? "NEEDS_INPUT" : "COMPLETED";
    run.progress = 100;
    run.currentStage = "human-review";
    run.completedAt = new Date();
    await persistRun(db, run);

    const now = new Date();
    const profile = pipelineResult.profile || {
      mode: processor === "fixture" ? "LOCAL_FIXTURE" : "SPECIALIST_PIPELINE",
      documents: [],
    };
    const canonicalSpec = buildCanonicalContractProjectSpec({
      importId,
      proposalVersion: importRecord.version,
      proposal: pipelineResult.proposal,
      profile,
      sourceUnits: units,
      validationIssues: issues,
      questions,
      review: independentReview,
    });
    const canonicalSpecId = `contract-spec-${sha256(`${importId}:v${importRecord.version}`).slice(0, 24)}`;
    await Promise.all([
      db.collection("extractionProposals").updateOne(
        { importId },
        {
          $set: {
            importId,
            proposal: pipelineResult.proposal,
            profile,
            validationIssues: issues,
            questions,
            canonicalSpecId,
            independentReview,
            version: importRecord.version,
            status: "PM_REVIEW",
            updatedAt: now,
          },
          $setOnInsert: { _id: `proposal-${randomUUID()}`, createdAt: now },
        },
        { upsert: true },
      ),
      db.collection("contractImports").updateOne(
        { _id: importId },
        {
          $set: {
            proposal: pipelineResult.proposal,
            documentProfile: profile,
            authorityOrder: profile.documents || [],
            validationIssues: issues,
            humanQuestions: questions,
            canonicalSpecId,
            independentReview,
            processingRunId: run._id,
            agentRunIds: (pipelineResult.receipts || []).map(
              (receipt) => receipt._id,
            ),
            state: "PM_REVIEW",
            lastError: null,
            updatedAt: now,
          },
          $push: {
            stageHistory: {
              state: "PM_REVIEW",
              at: now,
              actorId: "contract-agent",
            },
          },
        },
      ),
      ...(pipelineResult.receipts || []).map((receipt) =>
        db
          .collection("agentRuns")
          .replaceOne({ _id: receipt._id }, receipt, { upsert: true }),
      ),
      db.collection("contractProjectSpecs").replaceOne(
        { _id: canonicalSpecId },
        {
          _id: canonicalSpecId,
          importId,
          proposalVersion: importRecord.version,
          ...canonicalSpec,
          createdAt: now,
          updatedAt: now,
        },
        { upsert: true },
      ),
    ]);
    return {
      proposal: pipelineResult.proposal,
      profile,
      issues,
      questions,
      canonicalSpec,
      independentReview,
      manifest,
      run,
    };
  } catch (error) {
    const now = new Date();
    const safeError = String(
      error instanceof Error ? error.message : error,
    ).slice(0, 2000);
    const current =
      run.stages.find((stage) => stage.status === "FAILED") ||
      run.stages.find((stage) => stage.id === run.currentStage);
    if (current) {
      current.status = "FAILED";
      current.detail = safeError;
      current.completedAt = now;
      run.currentStage = current.id;
    }
    run.status = "FAILED";
    run.error = safeError;
    run.completedAt = now;
    await Promise.all([
      persistRun(db, run),
      db.collection("contractImports").updateOne(
        { _id: importId },
        {
          $set: {
            state: "RETRYABLE_FAILED",
            lastError: safeError,
            updatedAt: now,
          },
          $push: {
            stageHistory: {
              state: "RETRYABLE_FAILED",
              at: now,
              actorId: "contract-agent",
            },
          },
        },
      ),
    ]);
    throw error;
  }
}
