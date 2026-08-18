import { randomUUID } from "node:crypto";
import {
  hasExtractedFinanceTerms,
  planItemRequiresReview,
  requiresContractSource,
} from "../src/lib/contract-review.js";
import {
  matchesProjectPeriod,
  sourceRefsSupportRange,
} from "../src/lib/source-date-evidence.js";

export { planItemRequiresReview };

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
  "managerId",
];

export function relevantValidationIssues(proposal, validationIssues = []) {
  return validationIssues.filter(
    (issue) =>
      !(
        issue.code === "MISSING_SOURCE_REFERENCE" &&
        issue.path === "finance" &&
        !hasExtractedFinanceTerms(proposal?.finance)
      ),
  );
}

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

function normalizedPlanKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 80);
}

function mergeUnique(values = []) {
  return [
    ...new Set(values.map((value) => String(value).trim()).filter(Boolean)),
  ];
}

const operationalKind = Object.freeze({
  ACTIVITY: "Activity",
  DELIVERABLE: "Deliverable",
  MILESTONE: "Milestone",
  DEADLINE: "Milestone",
  RECURRING_PROCESS: "Recurring process",
  CONTROL: "Control",
  EXTERNAL_DEPENDENCY: "External dependency",
});

function repeatedCommitment(activity) {
  const citedText = (activity.sourceRefs || [])
    .map((reference) => reference.excerpt || "")
    .join(" ");
  const context = `${activity.title || ""} ${activity.description || ""} ${citedText}`;
  const explicit = Number(activity.plannedInstances);
  if (Number.isFinite(explicit) && explicit > 1) {
    const inferredPattern = /peer\s*network/i.test(context)
      ? `${Math.floor(explicit)} sessions`
      : /accelerator/i.test(context)
        ? `${Math.floor(explicit)} cohorts`
        : null;
    return {
      plannedInstances: Math.floor(explicit),
      recurrence: activity.recurrence || inferredPattern,
    };
  }

  const peerSessions =
    /peer\s*network/i.test(context) &&
    context.match(
      /(?:sessions?[^\d]{0,20})?(?:\d+(?:\.\d+)?\s*hours?\s*[x×]\s*(\d+)|\b(\d+)\s+sessions?\b)/i,
    );
  if (peerSessions)
    return {
      plannedInstances: Number(peerSessions[1] || peerSessions[2]),
      recurrence: `${peerSessions[1] || peerSessions[2]} sessions`,
    };

  const accelerators =
    /accelerator/i.test(context) &&
    context.match(/\b(\d+)\s+accelerator(?:s|\s+programmes?)?\b/i);
  if (accelerators)
    return {
      plannedInstances: Number(accelerators[1]),
      recurrence: `${accelerators[1]} cohorts`,
    };
  return {
    plannedInstances:
      activity.plannedInstances == null
        ? null
        : Math.max(1, Number(activity.plannedInstances) || 1),
    recurrence: activity.recurrence || null,
  };
}

function normalizeOperationalActivities(activities, project) {
  const merged = new Map();
  for (const candidate of activities || []) {
    if (candidate.planDisposition === "EXCLUDE_APPLICATION_ADMIN") continue;
    if (
      candidate.sourceRefs?.length &&
      candidate.sourceRefs.every(
        (reference) => reference.contextType === "STAFFING_ROLES",
      )
    )
      continue;
    const title = String(candidate.title || "").trim();
    const workstream = String(candidate.workstream || "Delivery").trim();
    if (!title) continue;
    if (
      /\b(?:application submission|equal opportunit|publicity|publication consent|promotional activit|acknowledg(?:e)?ment of funding|retain|retention|audit access|notice of audit|cooperation for audit|costs? for audit|copies? of reports?|relevant legislation|compliance monitoring|data protection|data management|information sharing|information security|secure storage|freedom of information|electronic files?|password management|subsidy control|public contracts regulations|procurement|environmental policy|recycled products?|ensure robust processes)\b|(?:retain|keep)\b[^.]{0,80}\b(?:financial\s+)?(?:records|accounts)\b|\bfinancial records\b[^.]{0,80}\b(?:7 years?|audit)\b|\brecords\b[^.]{0,80}\bavailable\b[^.]{0,40}\baudit\b|\b(?:protect|destroy|dispose)\b[^.]{0,80}\b(?:files?|data|records)\b/i.test(
        `${title} ${workstream}`,
      )
    )
      continue;
    const identity = `${normalizedPlanKey(workstream)}:${normalizedPlanKey(title)}`;
    const current = merged.get(identity);
    if (!current) {
      merged.set(identity, {
        ...candidate,
        title,
        workstream,
        activityKey:
          normalizedPlanKey(candidate.activityKey) || normalizedPlanKey(title),
        sourceRefs: candidate.sourceRefs || [],
        dependsOnKeys: candidate.dependsOnKeys || [],
        deliverables: candidate.deliverables || [],
        kpis: candidate.kpis || [],
        evidenceRequirements: candidate.evidenceRequirements || [],
      });
      continue;
    }
    current.sourceRefs = [
      ...new Map(
        [...current.sourceRefs, ...(candidate.sourceRefs || [])].map((ref) => [
          `${ref.sourceUnitId || ""}:${ref.excerptHash || ref.excerpt || ""}`,
          ref,
        ]),
      ).values(),
    ];
    for (const key of [
      "dependsOnKeys",
      "deliverables",
      "kpis",
      "evidenceRequirements",
    ])
      current[key] = mergeUnique([
        ...(current[key] || []),
        ...(candidate[key] || []),
      ]);
    for (const key of [
      "description",
      "ownerRole",
      "phase",
      "deliveryStream",
      "recurrence",
      "dependencyBasis",
      "dependencyRationale",
      "startDate",
      "endDate",
      "timingRationale",
    ])
      if (!current[key] && candidate[key]) current[key] = candidate[key];
    current.confidence = Math.max(
      Number(current.confidence || 0),
      Number(candidate.confidence || 0),
    );
  }

  const rows = [...merged.values()].map((activity) => {
    let timingBasis = activity.timingBasis || "HUMAN_REQUIRED";
    if (timingBasis === "PROPOSED_WINDOW") timingBasis = "HUMAN_REQUIRED";
    let startDate = activity.startDate || null;
    let endDate = activity.endDate || startDate;
    if (timingBasis === "EXACT_DATE" && !startDate && endDate)
      startDate = endDate;
    if (timingBasis === "EXACT_DATE" && startDate && !endDate)
      endDate = startDate;
    if (
      timingBasis === "EXACT_DATE" &&
      !sourceRefsSupportRange(activity.sourceRefs || [], startDate, endDate)
    ) {
      if (matchesProjectPeriod(startDate, endDate, project)) {
        timingBasis = "PROJECT_PERIOD_DERIVED";
      } else {
        timingBasis = "HUMAN_REQUIRED";
        startDate = null;
        endDate = null;
      }
    }
    if (timingBasis === "HUMAN_REQUIRED") {
      startDate = null;
      endDate = null;
    }
    const repetition = repeatedCommitment(activity);
    return {
      id: idFor("plan"),
      activityKey: activity.activityKey,
      planDisposition: activity.planDisposition || "INCLUDE",
      name: activity.title,
      description: activity.description || "",
      kind:
        repetition.plannedInstances > 1 && activity.kind === "ACTIVITY"
          ? "Recurring process"
          : operationalKind[activity.kind] || "Activity",
      workstream: activity.workstream,
      phase: activity.phase || null,
      deliveryStream: activity.deliveryStream || null,
      ownerId: null,
      ownerRole: activity.ownerRole || null,
      plannedInstances: repetition.plannedInstances,
      recurrence: repetition.recurrence,
      conditional: Boolean(activity.conditional),
      startDate,
      endDate,
      status: "Planned",
      progress: 0,
      layer: "OPERATIONAL_DELIVERY",
      assertionType:
        timingBasis === "EXACT_DATE"
          ? "EXPLICIT"
          : timingBasis === "PROJECT_PERIOD_DERIVED"
            ? "DERIVED"
            : "PLANNING_ASSUMPTION",
      dependencyIds: [],
      dependencyBasis:
        activity.dependencyBasis ||
        (activity.dependsOnKeys?.length ? "PLANNING_ASSUMPTION" : "NONE"),
      dependencyRationale: activity.dependencyRationale || "",
      dependencyKeys: mergeUnique(activity.dependsOnKeys || []).map(
        normalizedPlanKey,
      ),
      reportable: true,
      obligationId: null,
      linkedRecordType: null,
      linkedRecordId: null,
      dateBasis:
        timingBasis === "EXACT_DATE"
          ? "EXACT"
          : timingBasis === "PROJECT_PERIOD_DERIVED"
            ? "PROJECT_PERIOD_DERIVED"
            : timingBasis === "SOURCE_RELATIVE"
              ? "SOURCE_RELATIVE"
              : timingBasis === "PROPOSED_WINDOW"
                ? "PROPOSED_WINDOW"
                : "HUMAN_REQUIRED",
      timingRationale: activity.timingRationale || "",
      planningConfidence: Number(activity.confidence || 0),
      deliverables: mergeUnique(activity.deliverables || []),
      kpis: mergeUnique(activity.kpis || []),
      evidenceRequirements: mergeUnique(activity.evidenceRequirements || []),
      sourceRefs: activity.sourceRefs || [],
      reviewStatus: [
        "PROPOSED_WINDOW",
        "HUMAN_REQUIRED",
        "PROJECT_PERIOD_DERIVED",
      ].includes(timingBasis)
        ? "REVIEW_REQUIRED"
        : timingBasis === "SOURCE_RELATIVE"
          ? "REVIEW_REQUIRED"
          : "NOT_REQUIRED",
      weight: 1,
    };
  });
  const byKey = new Map(rows.map((row) => [row.activityKey, row.id]));
  const resolved = rows.map(({ dependencyKeys, ...row }) => ({
    ...row,
    dependencyIds: mergeUnique(dependencyKeys)
      .map((key) => byKey.get(key))
      .filter((id) => id && id !== row.id),
  }));
  return resolved;
}

export function confirmDatedPlanItems(
  planItems = [],
  actor,
  reviewedAt = new Date(),
) {
  let confirmedCount = 0;
  const confirmed = planItems.map((item) => {
    if (
      item.reviewStatus === "REVIEW_REQUIRED" &&
      item.startDate &&
      item.endDate
    ) {
      confirmedCount += 1;
      return {
        ...item,
        dateBasis: "USER_CONFIRMED",
        reviewStatus: "CONFIRMED",
        reviewNote: `Bulk-confirmed by ${actor.name}`,
        reviewedAt,
        reviewedBy: actor._id,
      };
    }
    return item;
  });
  return { planItems: confirmed, confirmedCount };
}

export function acceptAllPlanItems(
  planItems = [],
  actor,
  reviewedAt = new Date(),
) {
  let acceptedCount = 0;
  let assignedCount = 0;
  let confirmedCount = 0;
  let unresolvedCount = 0;
  const accepted = planItems.map((item) => {
    if (item.reviewStatus === "EXCLUDED") return item;
    acceptedCount += 1;
    const ownerId = item.ownerId || actor._id;
    if (!item.ownerId) assignedCount += 1;
    const requiresReview = planItemRequiresReview(item);
    const hasDates = Boolean(item.startDate && item.endDate);
    const canConfirm = requiresReview || item.reviewStatus === "CONFIRMED";
    if (canConfirm) confirmedCount += 1;
    if (requiresReview && !canConfirm) unresolvedCount += 1;
    return {
      ...item,
      ownerId,
      ...(canConfirm
        ? {
            dateBasis: hasDates
              ? item.dateBasis === "EXACT"
                ? "EXACT"
                : "USER_CONFIRMED"
              : "UNSCHEDULED",
            reviewStatus: "CONFIRMED",
          }
        : {}),
      reviewNote:
        item.reviewNote ||
        (hasDates
          ? `Accepted in bulk by ${actor.name || actor._id}`
          : `Accepted as unscheduled work by ${actor.name || actor._id}`),
      reviewedAt,
      reviewedBy: actor._id,
    };
  });
  return {
    planItems: accepted,
    acceptedCount,
    assignedCount,
    confirmedCount,
    unresolvedCount,
  };
}

export function detachExcludedPlanDependencies(
  planItems = [],
  excludedPlanItemId,
) {
  let detachedDependencyCount = 0;
  const next = planItems.map((item) => {
    const dependencies = item.dependencyIds || [];
    const dependencyIds = dependencies.filter(
      (dependencyId) => dependencyId !== excludedPlanItemId,
    );
    detachedDependencyCount += dependencies.length - dependencyIds.length;
    return dependencyIds.length === dependencies.length
      ? item
      : { ...item, dependencyIds };
  });
  return { planItems: next, detachedDependencyCount };
}

export function buildContractProposal(input = {}) {
  const project = input.project || {};
  const obligations = (input.obligations || []).map(normalizeObligation);
  const projectSourceRefs = input.projectSourceRefs || [];
  const eventCommitments = [];
  const events = [];
  const hasOperationalPlan = Array.isArray(input.operationalActivities);
  const planItems = hasOperationalPlan
    ? normalizeOperationalActivities(input.operationalActivities, project)
    : [];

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
      if (!hasOperationalPlan)
        planItems.push({
          id: idFor("plan"),
          name: obligation.title,
          kind: "Workstream",
          workstream: "Event delivery",
          ownerId: null,
          ownerRole: null,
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
          reviewStatus: "NOT_REQUIRED",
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
          ownerId: null,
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
          reviewStatus: "NOT_REQUIRED",
          weight: 1,
        });
      }
    } else if (!hasOperationalPlan) {
      planItems.push({
        id: idFor("plan"),
        name: obligation.title,
        kind: obligation.type === "MILESTONE" ? "Milestone" : "Deliverable",
        workstream: obligation.type.replaceAll("_", " "),
        ownerId: null,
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
        reviewStatus: "NOT_REQUIRED",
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
  const blockers = relevantValidationIssues(proposal, validationIssues)
    .filter((issue) => issue.severity === "BLOCKER")
    .map((issue) => `Resolve extraction issue: ${issue.code}`);
  if (stage === "operational") {
    for (const target of proposal.targetProfile || []) {
      if (
        target.status === "SOURCE_CONFLICT" &&
        target.resolutionStatus !== "HUMAN_PROVIDED" &&
        target.reviewStatus !== "EXCLUDED"
      )
        blockers.push(
          `${target.metric || target.name || "Contract value"} has a source conflict requiring an owner decision`,
        );
    }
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
    for (const item of proposal.planItems || []) {
      if (item.reviewStatus === "EXCLUDED") continue;
      if (planItemRequiresReview(item))
        blockers.push(`Confirm proposed plan item: ${item.name}`);
    }
  }
  if (stage === "impact") {
    if (!proposal.coverage?.length)
      blockers.push("Complete the contract clause coverage audit");
    for (const row of proposal.coverage || []) {
      if (row.status === "REVIEW_REQUIRED")
        blockers.push(
          `Resolve coverage item: ${row.clause || "Unnamed clause"}`,
        );
      if (
        row.status === "EXTRACTED" &&
        requiresContractSource(row) &&
        !row.sourceRefs?.length
      )
        blockers.push(
          `Link a source to coverage item: ${row.clause || "Unnamed clause"}`,
        );
    }
    for (const obligation of proposal.obligations || []) {
      if (requiresContractSource(obligation) && !obligation.sourceRefs?.length)
        blockers.push(`Link a source to obligation: ${obligation.title}`);
    }
    for (const output of proposal.outputs || []) {
      if (requiresContractSource(output) && !output.sourceRefs?.length)
        blockers.push(`Link a source to output: ${output.name || output.code}`);
    }
    if (
      hasExtractedFinanceTerms(proposal.finance) &&
      requiresContractSource(proposal.finance) &&
      !proposal.finance.sourceRefs?.length
    )
      blockers.push("Link a source to the proposed finance terms");
  }
  return blockers;
}

export function approveImportAsOwner(importRecord, input) {
  if (Number(importRecord.version) !== Number(input.expectedVersion))
    throw new Error("The proposal changed; reload before approving");
  if (!["PM_REVIEW", "IMPACT_REVIEW"].includes(importRecord.state))
    throw new Error("The import is not awaiting owner approval");

  const ownerId = importRecord.ownerId || importRecord.createdBy;
  if (!ownerId)
    throw new Error("The contract owner is not recorded for this import");
  if (input.actor?._id !== ownerId)
    throw new Error(
      "Only the contract owner can approve and create the project",
    );

  const approvedAt = new Date();
  const ownerApproval = {
    actorId: input.actor._id,
    version: importRecord.version,
    approvedAt,
    mode: "OWNER_LED",
    reviewScopes: ["operational", "impact"],
  };
  const approvals = {
    ...(importRecord.approvals || {}),
    owner: ownerApproval,
    operational: {
      actorId: input.actor._id,
      version: importRecord.version,
      approvedAt,
      mode: "OWNER_LED",
    },
    impact: {
      actorId: input.actor._id,
      version: importRecord.version,
      approvedAt,
      mode: "OWNER_LED",
    },
  };

  return {
    ...importRecord,
    ownerId,
    reviewMode: "OWNER_LED",
    approvals,
    state: "APPROVED",
  };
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
