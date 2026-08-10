import { createHash, randomUUID } from "node:crypto";
import {
  buildCompositeConfidence,
  buildContractProposal,
  orderDocumentPackage,
} from "./contract-intelligence.mjs";
import { parseAsset } from "./document-parsers.mjs";
import {
  buildSourceManifest,
  routeSourceUnits,
} from "./contract-source-manifest.mjs";
import { contractProcessor } from "./contract-runtime.mjs";

export const CONTRACT_PIPELINE_VERSION = "contract-pipeline-v2";

export const processingStageDefinitions = Object.freeze([
  ["ingest", "Read source documents"],
  ["classify", "Classify and route source units"],
  ["project", "Extract project details"],
  ["delivery", "Extract obligations and outputs"],
  ["schedule", "Extract schedule and Gantt"],
  ["finance", "Validate finance and workbooks"],
  ["reporting", "Extract reporting and compliance"],
  ["reconcile", "Reconcile contract sources"],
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
  for (const [field, value] of Object.entries(proposal.project || {})) {
    if (value?.value != null && value.value !== "")
      targets.push({ path: `project.${field}`, value });
  }
  for (const [index, obligation] of (proposal.obligations || []).entries())
    targets.push({ path: `obligations.${index}`, value: obligation });
  for (const [index, output] of (proposal.outputs || []).entries())
    targets.push({ path: `outputs.${index}`, value: output });
  if (proposal.finance)
    targets.push({ path: "finance", value: proposal.finance });
  for (const [index, coverage] of (proposal.coverage || []).entries()) {
    if (coverage.status !== "EXCLUDED")
      targets.push({ path: `coverage.${index}`, value: coverage });
  }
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

export function reconcileSpecialistResults(results = {}, users = []) {
  const userByName = new Map(
    users.map((user) => [normalizedKey(user.name), user._id]),
  );
  const personFieldMap = {
    leadName: "leadId",
    managerName: "managerId",
    reportingToName: "reportingToId",
  };
  const issues = [];
  const applicationDocuments = (results.project?.documents || []).filter(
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
  const supportedFacts = (results.project?.facts || []).filter(
    (fact) => !genericApplicationNameFacts.includes(fact),
  );
  const personFacts = supportedFacts.filter(
    (fact) => personFieldMap[fact.field],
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
  const deliveryObligations = mergeRows(
    results.delivery?.obligations || [],
    (row) => `${row.type}:${normalizedKey(row.title)}`,
  );
  const obligations = attachSchedules(
    deliveryObligations,
    results.schedule?.scheduleItems,
  ).map((item) => ({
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
  }));
  const outputs = mergeRows(
    results.delivery?.outputs || [],
    (row) => `${normalizedKey(row.code)}:${normalizedKey(row.name)}`,
  );
  const { finance, issues: financeIssues } = reconcileFinance(
    results.finance?.financeCandidates,
  );
  issues.push(...financeIssues);
  const coverage = mergeRows(results.reporting?.coverage || [], (row) =>
    normalizedKey(row.clause),
  );
  const proposal = buildContractProposal({
    project: {},
    obligations,
    outputs,
    reporting: { modules: results.reporting?.reportingModules || [] },
    finance,
    coverage,
  });
  proposal.project = project;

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
    mergeRows(results.project?.documents || [], (row) => row.assetId).map(
      (document) => ({
        ...document,
        id: document.assetId,
        ...(document.documentType === "APPLICATION" && document.effectiveDate
          ? {
              applicationSignedDate: document.effectiveDate,
              effectiveDate: null,
            }
          : {}),
      }),
    ),
  );
  return {
    proposal,
    profile: {
      ...(results.project?.documentProfile || {}),
      documents,
      workbookFindings: results.finance?.workbookFindings || [],
    },
    issues,
  };
}

function accountingIssues(manifest, units) {
  const issues = [];
  for (const item of manifest.assetAccounting || []) {
    if (!item.complete)
      issues.push({
        code: "INCOMPLETE_SOURCE_ACCOUNTING",
        severity: "BLOCKER",
        path: `asset.${item.assetId}`,
        message: `${item.assetName || item.assetId} exceeded a parser safety limit; the omitted content requires review`,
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
  run.currentStage = stageId;
  run.progress =
    status === "COMPLETED" || status === "SKIPPED"
      ? Math.round(((index + 1) / run.stages.length) * 100)
      : Math.round((index / run.stages.length) * 100);
  await persistRun(db, run);
}

export async function runContractAgentPipeline(
  db,
  importId,
  { processor = contractProcessor(), fixture = null, specialistInvoke } = {},
) {
  const importRecord = await db
    .collection("contractImports")
    .findOne({ _id: importId });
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
    await updateStage(
      db,
      run,
      "ingest",
      "COMPLETED",
      `${assets.length} source file${assets.length === 1 ? "" : "s"} read`,
    );

    await updateStage(
      db,
      run,
      "classify",
      "RUNNING",
      "Creating source-unit manifest",
    );
    const built = buildSourceManifest(importId, parsedDocuments, assets);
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
      const specialistResult = await runGeminiSpecialists({
        importId,
        sourceUnits: units,
        invoke: specialistInvoke,
        onSpecialistProgress: (stageId, update) => {
          const write = progressWrite.then(() =>
            updateStage(db, run, stageId, update.status, update.detail),
          );
          progressWrite = write.catch(() => {});
          return write;
        },
      });
      specialistResult.results.project ||= {
        documentProfile: {},
        documents: [],
        facts: [],
      };
      specialistResult.results.project.facts = [
        ...(specialistResult.results.project.facts || []),
        ...extractDeterministicProjectFacts(units),
      ];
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
      );
      pipelineResult = {
        ...reconciled,
        receipts: specialistResult.receipts,
        processedUnitIds: specialistResult.processedUnitIds,
      };
    } else {
      throw new Error("Contract processing is disabled");
    }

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
    await updateStage(
      db,
      run,
      "verify",
      "RUNNING",
      "Checking citations and source accounting",
    );
    const issues = [
      ...(pipelineResult.issues || []),
      ...accountingIssues(manifest, units),
      ...verifySourceBackedProposal(pipelineResult.proposal, units),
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
    ]);
    return {
      proposal: pipelineResult.proposal,
      profile,
      issues,
      questions,
      manifest,
      run,
    };
  } catch (error) {
    const now = new Date();
    const safeError = String(
      error instanceof Error ? error.message : error,
    ).slice(0, 2000);
    const current = run.stages.find((stage) => stage.id === run.currentStage);
    if (current) {
      current.status = "FAILED";
      current.detail = safeError;
      current.completedAt = now;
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
