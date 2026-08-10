import { randomUUID } from "node:crypto";

const documentAuthority = {
  EXECUTED_CONTRACT: 100,
  SIGNED_VARIATION: 90,
  AWARD_LETTER: 80,
  SCHEDULE: 70,
  APPLICATION: 60,
  REPORTING_TEMPLATE: 50,
  SUPPORTING_DOCUMENT: 40,
};

export const importStates = Object.freeze([
  "UPLOADED",
  "QUARANTINED",
  "VALIDATING",
  "PROFILED",
  "EXTRACTING",
  "VALIDATING_RESULT",
  "PM_REVIEW",
  "IMPACT_REVIEW",
  "APPROVED",
  "MATERIALIZING",
  "ACTIVE",
  "RETRYABLE_FAILED",
  "TERMINAL_FAILED",
  "CANCELLED",
]);

const requiredOperationalFields = [
  "name",
  "type",
  "startDate",
  "endDate",
  "description",
  "leadId",
  "managerId",
  "reportingToId",
];

export function orderDocumentPackage(documents = []) {
  return [...documents].sort(
    (left, right) =>
      (documentAuthority[right.documentType] || 0) -
        (documentAuthority[left.documentType] || 0) ||
      String(left.id || left._id).localeCompare(String(right.id || right._id)),
  );
}

export function buildCompositeConfidence({
  modelConfidence = 0,
  hasSource = false,
  passesAgree = false,
  deterministicValid = false,
}) {
  const boundedModel = Math.max(0, Math.min(1, Number(modelConfidence) || 0));
  const score =
    boundedModel * 0.4 +
    (hasSource ? 0.25 : 0) +
    (passesAgree ? 0.2 : 0) +
    (deterministicValid ? 0.15 : 0);
  return Math.round(score * 1000) / 1000;
}

function idFor(prefix) {
  return `${prefix}-${randomUUID()}`;
}

function proposalField(value, sourceRefs = []) {
  const explicit = value !== undefined && value !== null && value !== "";
  return {
    value: explicit ? value : null,
    status: explicit ? "EXPLICIT" : "MISSING",
    compositeConfidence: buildCompositeConfidence({
      modelConfidence: explicit ? 0.9 : 0,
      hasSource: sourceRefs.length > 0,
      passesAgree: false,
      deterministicValid: explicit,
    }),
    sourceRefs,
    reviewNote: null,
  };
}

function normalizeObligation(obligation) {
  return {
    id: obligation.id || idFor("obligation"),
    type: obligation.type || "DELIVERABLE",
    title: obligation.title || "Untitled obligation",
    description: obligation.description || "",
    target: obligation.target || null,
    startDate: obligation.startDate || null,
    endDate: obligation.endDate || obligation.dueDate || null,
    evidenceRequirements: obligation.evidenceRequirements || [],
    scheduledEvents: obligation.scheduledEvents || [],
    sourceRefs: obligation.sourceRefs || [],
    status: "Proposed",
  };
}

export function buildContractProposal(input = {}) {
  const project = input.project || {};
  const obligations = (input.obligations || []).map(normalizeObligation);
  const projectSourceRefs = input.projectSourceRefs || [];
  const eventCommitments = [];
  const events = [];
  const planItems = [];

  for (const obligation of obligations) {
    if (obligation.type === "EVENT") {
      const commitmentId = idFor("commitment");
      eventCommitments.push({
        id: commitmentId,
        obligationId: obligation.id,
        name: obligation.title,
        targetCount: Number(obligation.target?.value) || 0,
        participantTarget:
          obligation.target?.participantTarget == null
            ? null
            : Number(obligation.target.participantTarget),
        startDate: obligation.startDate,
        endDate: obligation.endDate,
        evidenceRequirements: obligation.evidenceRequirements,
        sourceRefs: obligation.sourceRefs,
        status: "Proposed",
      });
      planItems.push({
        id: idFor("plan"),
        name: obligation.title,
        kind: "Workstream",
        workstream: "Event delivery",
        ownerId: project.managerId || null,
        startDate: obligation.startDate || project.startDate || null,
        endDate: obligation.endDate || project.endDate || null,
        status: "Planned",
        progress: 0,
        dependencyIds: [],
        reportable: true,
        obligationId: obligation.id,
        linkedRecordType: "eventCommitment",
        linkedRecordId: commitmentId,
        dateBasis:
          obligation.startDate || obligation.endDate ? "EXACT" : "ESTIMATED",
        sourceRefs: obligation.sourceRefs,
        weight: 1,
      });
      for (const scheduled of obligation.scheduledEvents || []) {
        if (!scheduled.startDate) continue;
        const eventId = scheduled.id || idFor("event");
        events.push({
          id: eventId,
          commitmentId,
          obligationId: obligation.id,
          name: scheduled.name || obligation.title,
          startDate: scheduled.startDate,
          endDate: scheduled.endDate || scheduled.startDate,
          venue: scheduled.venue || null,
          status: "PLANNING",
          sourceRefs: scheduled.sourceRefs || obligation.sourceRefs,
        });
        planItems.push({
          id: idFor("plan"),
          name: scheduled.name || obligation.title,
          kind: "Milestone",
          workstream: "Event delivery",
          ownerId: project.managerId || null,
          startDate: scheduled.startDate,
          endDate: scheduled.endDate || scheduled.startDate,
          status: "Planned",
          progress: 0,
          dependencyIds: [],
          reportable: true,
          obligationId: obligation.id,
          linkedRecordType: "event",
          linkedRecordId: eventId,
          dateBasis: "EXACT",
          sourceRefs: scheduled.sourceRefs || obligation.sourceRefs,
          weight: 1,
        });
      }
    } else {
      planItems.push({
        id: idFor("plan"),
        name: obligation.title,
        kind: obligation.type === "MILESTONE" ? "Milestone" : "Deliverable",
        workstream: obligation.type.replaceAll("_", " "),
        ownerId: project.managerId || null,
        startDate: obligation.startDate || project.startDate || null,
        endDate: obligation.endDate || project.endDate || null,
        status: "Planned",
        progress: 0,
        dependencyIds: [],
        reportable: true,
        obligationId: obligation.id,
        linkedRecordType: null,
        linkedRecordId: null,
        dateBasis:
          obligation.startDate || obligation.endDate ? "EXACT" : "ESTIMATED",
        sourceRefs: obligation.sourceRefs,
        weight: 1,
      });
    }
  }

  return {
    project: Object.fromEntries(
      [
        "name",
        "type",
        "startDate",
        "endDate",
        "description",
        "leadId",
        "managerId",
        "reportingToId",
      ].map((key) => [key, proposalField(project[key], projectSourceRefs)]),
    ),
    obligations,
    eventCommitments,
    events,
    planItems,
    outputs: input.outputs || [],
    reporting: input.reporting || { modules: [] },
    finance: input.finance || null,
    coverage: input.coverage || [],
  };
}

export function buildLocalContractProposal(name) {
  return buildContractProposal({
    project: { name: name || null },
    obligations: [],
    outputs: [],
    reporting: { modules: [] },
    finance: null,
    coverage: [],
  });
}

function mergeObjects(current, patch) {
  if (
    !current ||
    !patch ||
    typeof current !== "object" ||
    typeof patch !== "object" ||
    Array.isArray(current) ||
    Array.isArray(patch)
  )
    return patch;
  return Object.fromEntries(
    [...new Set([...Object.keys(current), ...Object.keys(patch)])].map(
      (key) => [
        key,
        key in patch ? mergeObjects(current[key], patch[key]) : current[key],
      ],
    ),
  );
}

export function applyProposalCorrection(
  importRecord,
  patch,
  actorId,
  expectedVersion,
) {
  if (Number(importRecord.version) !== Number(expectedVersion))
    throw new Error("The proposal changed; reload before saving");
  return {
    ...importRecord,
    proposal: mergeObjects(importRecord.proposal || {}, patch),
    version: Number(importRecord.version || 0) + 1,
    state: "PM_REVIEW",
    approvals: {},
    updatedAt: new Date(),
    updatedBy: actorId,
  };
}

export function getApprovalBlockers(proposal, stage, validationIssues = []) {
  if (!proposal) return ["The extraction proposal is not available"];
  const blockers = validationIssues
    .filter((issue) => issue.severity === "BLOCKER")
    .map((issue) => `Resolve extraction issue: ${issue.code}`);
  if (stage === "operational") {
    for (const key of requiredOperationalFields) {
      const field = proposal.project?.[key];
      if (
        !field ||
        field.value === null ||
        field.value === "" ||
        ["MISSING", "CONFLICT"].includes(field.status)
      )
        blockers.push(`Resolve project field: ${key}`);
    }
    const start = proposal.project?.startDate?.value;
    const end = proposal.project?.endDate?.value;
    if (start && end && new Date(end) < new Date(start))
      blockers.push("Project end date cannot be before the start date");
  }
  if (stage === "impact") {
    if (!proposal.coverage?.length)
      blockers.push("Complete the contract clause coverage audit");
    for (const row of proposal.coverage || []) {
      if (row.status === "REVIEW_REQUIRED")
        blockers.push(
          `Resolve coverage item: ${row.clause || "Unnamed clause"}`,
        );
      if (row.status === "EXTRACTED" && !row.sourceRefs?.length)
        blockers.push(
          `Link a source to coverage item: ${row.clause || "Unnamed clause"}`,
        );
    }
    for (const obligation of proposal.obligations || []) {
      if (!obligation.sourceRefs?.length)
        blockers.push(`Link a source to obligation: ${obligation.title}`);
    }
    for (const output of proposal.outputs || []) {
      if (!output.sourceRefs?.length)
        blockers.push(`Link a source to output: ${output.name || output.code}`);
    }
    const hasFinanceTerms = [
      proposal.finance?.contractValue,
      proposal.finance?.approvedBudget,
      proposal.finance?.matchFunding,
    ].some((value) => value !== null && value !== undefined && value !== "");
    if (hasFinanceTerms && !proposal.finance.sourceRefs?.length)
      blockers.push("Link a source to the proposed finance terms");
  }
  return blockers;
}

export function approveImportStage(importRecord, input) {
  if (Number(importRecord.version) !== Number(input.expectedVersion))
    throw new Error("The proposal changed; reload before approving");
  const approvals = { ...(importRecord.approvals || {}) };
  if (input.stage === "operational") {
    if (
      input.actor.role !== "programme_manager" &&
      input.actor.role !== "platform_admin"
    )
      throw new Error("Only a Programme Manager can approve operational data");
    if (importRecord.state !== "PM_REVIEW")
      throw new Error("The import is not awaiting operational approval");
    approvals.operational = {
      actorId: input.actor._id,
      version: importRecord.version,
      approvedAt: new Date(),
    };
    return { ...importRecord, approvals, state: "IMPACT_REVIEW" };
  }
  if (input.stage === "impact") {
    if (
      input.actor.role !== "impact_officer" &&
      input.actor.role !== "platform_admin"
    )
      throw new Error("Only an Impact Officer can approve reporting data");
    if (importRecord.state !== "IMPACT_REVIEW")
      throw new Error("The import is not awaiting impact approval");
    const sameActor = approvals.operational?.actorId === input.actor._id;
    if (sameActor && input.actor.role !== "platform_admin")
      throw new Error(
        "Impact approval must be completed by a different person",
      );
    if (sameActor && !input.overrideReason)
      throw new Error("A platform administrator override requires a reason");
    approvals.impact = {
      actorId: input.actor._id,
      version: importRecord.version,
      approvedAt: new Date(),
      override: sameActor,
      overrideReason: sameActor ? input.overrideReason : null,
    };
    return { ...importRecord, approvals, state: "APPROVED" };
  }
  throw new Error("Unknown approval stage");
}
