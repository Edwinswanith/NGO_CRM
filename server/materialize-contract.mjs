import { createHash } from "node:crypto";
import { publishOutboxEvent } from "./outbox.mjs";

function stableId(prefix, importId, index) {
  const suffix = createHash("sha256")
    .update(`${importId}:${prefix}:${index}`)
    .digest("hex")
    .slice(0, 18);
  return `${prefix}-${suffix}`;
}

function fieldValue(field, fallback = null) {
  return field?.value ?? fallback;
}

function dateOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? null : date;
}

async function replaceMany(collection, records, session) {
  for (const record of records) {
    await collection.replaceOne({ _id: record._id }, record, {
      upsert: true,
      session,
    });
  }
}

export function buildFinancialSummaryRecords({
  proposal,
  importId,
  contractId,
  projectId,
  actorId,
  now,
}) {
  const records = proposal.finance
    ? [
        {
          _id: stableId("finance", importId, 0),
          contractId,
          projectId,
          period: "Contract total",
          contractValue: proposal.finance.contractValue,
          budget:
            proposal.finance.approvedBudget ??
            proposal.finance.contractValue ??
            null,
          currency: proposal.finance.currency || "GBP",
          matchFunding: proposal.finance.matchFunding,
          actual: null,
          forecast: null,
          variance: null,
          sourceRefs: proposal.finance.sourceRefs || [],
          status: "Pending approval",
          version: 1,
          createdAt: now,
          createdBy: actorId,
        },
      ]
    : [];
  const scheduledTargets = (proposal.targetProfile || []).filter(
    (target) =>
      target.metricType === "FINANCE" &&
      target.reviewStatus !== "EXCLUDED" &&
      target.resolutionStatus !== "EXCLUDED" &&
      Array.isArray(target.periods) &&
      target.periods.length > 1,
  );
  for (const target of scheduledTargets) {
    for (const period of target.periods) {
      const budget = Number(period.targetValue);
      if (!period.label || !Number.isFinite(budget)) continue;
      records.push({
        _id: stableId("finance", importId, records.length),
        contractId,
        projectId,
        period: period.label,
        metric: target.metric,
        contractValue: null,
        budget,
        currency: proposal.finance?.currency || "GBP",
        matchFunding: null,
        actual: null,
        forecast: null,
        variance: null,
        sourceRefs: period.sourceRefs || target.sourceRefs || [],
        status: "Contract target",
        version: 1,
        createdAt: now,
        createdBy: actorId,
      });
    }
  }
  return records;
}

function normalizedLabel(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function buildContractControlRecords({
  proposal,
  importId,
  contractId,
  projectId,
  actorId,
  now,
}) {
  const excludedCoverage = (proposal.coverage || []).filter(
    (row) => row.status === "EXCLUDED",
  );
  const excludedLabels = new Set(
    excludedCoverage
      .map((row) => normalizedLabel(row.clause || row.title))
      .filter(Boolean),
  );
  const excludedSourceUnits = new Set(
    excludedCoverage.flatMap((row) =>
      (row.sourceRefs || []).map((ref) => ref.sourceUnitId).filter(Boolean),
    ),
  );

  return (proposal.contractControls || [])
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (
        item.reviewStatus === "EXCLUDED" ||
        item.resolutionStatus === "EXCLUDED"
      )
        return false;
      const label = normalizedLabel(item.title || item.clause);
      if (label && excludedLabels.has(label)) return false;
      return !(item.sourceRefs || []).some((ref) =>
        excludedSourceUnits.has(ref.sourceUnitId),
      );
    })
    .map(({ item, index }) => ({
      ...item,
      _id: stableId("control", importId, index),
      contractId,
      projectId,
      status: "CONFIRMED",
      confirmedAt: now,
      confirmedBy: actorId,
      version: 1,
      createdAt: now,
      createdBy: actorId,
    }));
}

export async function materializeApprovedImport(db, importRecord, actor) {
  if (importRecord.state !== "APPROVED")
    throw new Error(
      "The current proposal must be approved before materialisation",
    );
  const proposal = importRecord.proposal;
  if (!proposal) throw new Error("The approved extraction proposal is missing");

  const importId = importRecord._id;
  const contractId = stableId("contract", importId, 0);
  const projectId = stableId("project", importId, 0);
  const now = new Date();
  const project = {
    _id: projectId,
    contractId,
    contractImportId: importId,
    name: fieldValue(proposal.project.name, "Untitled contract project"),
    type: fieldValue(proposal.project.type, "Programme delivery"),
    description: fieldValue(proposal.project.description, ""),
    managerId: fieldValue(proposal.project.managerId, actor._id),
    leadId: fieldValue(proposal.project.leadId),
    reportingToId: fieldValue(proposal.project.reportingToId),
    startDate: dateOrNull(fieldValue(proposal.project.startDate)),
    dueDate: dateOrNull(fieldValue(proposal.project.endDate)),
    status: "In progress",
    health: "Watch",
    planHealth: "Watch",
    priority: "High",
    progress: 0,
    source: "contract-intelligence",
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: actor._id,
  };
  const contract = {
    _id: contractId,
    importId,
    projectId,
    name: project.name,
    status: "ACTIVE",
    assetIds: importRecord.assetIds,
    authorityOrder: importRecord.authorityOrder || [],
    startDate: project.startDate,
    endDate: project.dueDate,
    version: 1,
    approvedAt: now,
    approvals: importRecord.approvals,
    createdAt: now,
    createdBy: actor._id,
  };
  const included = (items = []) =>
    items
      .map((item, index) => ({ item, index }))
      .filter(
        ({ item }) =>
          item.reviewStatus !== "EXCLUDED" &&
          item.resolutionStatus !== "EXCLUDED",
      );
  const obligationIds = new Map();
  const includedObligations = included(proposal.obligations);
  const excludedObligationIds = new Set(
    (proposal.obligations || [])
      .filter(
        (item) =>
          item.reviewStatus === "EXCLUDED" ||
          item.resolutionStatus === "EXCLUDED",
      )
      .map((item) => item.id),
  );
  const obligations = includedObligations.map(({ item, index }) => {
    const _id = stableId("obligation", importId, index);
    obligationIds.set(item.id, _id);
    return {
      ...item,
      _id,
      proposalId: item.id,
      contractId,
      projectId,
      status: "Active",
      version: 1,
      createdAt: now,
      createdBy: actor._id,
    };
  });
  const commitmentIds = new Map();
  const includedCommitments = included(proposal.eventCommitments).filter(
    ({ item }) => !excludedObligationIds.has(item.obligationId),
  );
  const includedCommitmentIds = new Set(
    includedCommitments.map(({ item }) => item.id),
  );
  const commitments = includedCommitments.map(({ item, index }) => {
    const _id = stableId("commitment", importId, index);
    commitmentIds.set(item.id, _id);
    return {
      ...item,
      _id,
      proposalId: item.id,
      contractId,
      projectId,
      obligationId: obligationIds.get(item.obligationId) || item.obligationId,
      targetCount: Number(item.targetCount) || 0,
      scheduledCount: (proposal.events || []).filter(
        (event) =>
          event.commitmentId === item.id &&
          event.reviewStatus !== "EXCLUDED" &&
          event.resolutionStatus !== "EXCLUDED",
      ).length,
      deliveredCount: 0,
      cancelledCount: 0,
      status: "ACTIVE",
      version: 1,
      createdAt: now,
      createdBy: actor._id,
    };
  });
  const eventIds = new Map();
  const commitmentByProposalId = new Map(
    includedCommitments.map(({ item }) => [item.id, item]),
  );
  const events = included(proposal.events)
    .filter(
      ({ item }) =>
        !excludedObligationIds.has(item.obligationId) &&
        (!item.commitmentId || includedCommitmentIds.has(item.commitmentId)),
    )
    .map(({ item, index }) => {
      const _id = stableId("event", importId, index);
      eventIds.set(item.id, _id);
      return {
        ...item,
        _id,
        contractId,
        projectId,
        commitmentId: commitmentIds.get(item.commitmentId) || item.commitmentId,
        obligationId: obligationIds.get(item.obligationId) || item.obligationId,
        ownerId: item.ownerId || null,
        ownerAssignmentBasis: item.ownerId ? "HUMAN_ASSIGNED" : "UNASSIGNED",
        type: item.type || "Contract event",
        startDate: dateOrNull(item.startDate),
        endDate: dateOrNull(item.endDate || item.startDate),
        capacity: Number(item.capacity) || 0,
        evidenceRequirements:
          item.evidenceRequirements ||
          commitmentByProposalId.get(item.commitmentId)?.evidenceRequirements ||
          [],
        version: 1,
        createdAt: now,
        createdBy: actor._id,
      };
    });
  const includedPlanItems = included(proposal.planItems)
    .filter(({ item }) => !excludedObligationIds.has(item.obligationId))
    .map(({ item }) => item);
  const planIds = new Map(
    includedPlanItems.map((item, index) => [
      item.id,
      stableId("plan", importId, index),
    ]),
  );
  const plans = includedPlanItems.map((item, index) => ({
    ...item,
    _id: stableId("plan", importId, index),
    id: stableId("plan", importId, index),
    contractId,
    projectId,
    obligationId: obligationIds.get(item.obligationId) || item.obligationId,
    linkedRecordId:
      item.linkedRecordType === "eventCommitment"
        ? commitmentIds.get(item.linkedRecordId) || item.linkedRecordId
        : item.linkedRecordType === "event"
          ? eventIds.get(item.linkedRecordId) || item.linkedRecordId
          : item.linkedRecordId,
    startDate: dateOrNull(item.startDate),
    endDate: dateOrNull(item.endDate),
    ownerId:
      item.ownerId ||
      importRecord.ownerId ||
      importRecord.createdBy ||
      actor._id,
    ownerAssignmentBasis: item.ownerId
      ? "HUMAN_ASSIGNED"
      : "DEFAULT_CONTRACT_OWNER",
    dependencyIds: (item.dependencyIds || [])
      .map((dependencyId) => planIds.get(dependencyId))
      .filter(Boolean),
    version: 1,
    createdAt: now,
    createdBy: actor._id,
  }));
  const outputs = included(proposal.outputs).map(({ item, index }) => ({
    _id: stableId("output", importId, index),
    contractId,
    projectId,
    code: item.code || `OUTPUT-${index + 1}`,
    name: item.name,
    description: item.description || "",
    targetValue: item.targetValue,
    targetUnit: item.targetUnit,
    quantity: 0,
    reportingPeriod: item.reportingPeriod,
    evidenceRequirements: item.evidenceRequirements || [],
    sourceRefs: item.sourceRefs || [],
    status: "Draft",
    version: 1,
    createdAt: now,
    createdBy: actor._id,
  }));
  const targetProfile = included(proposal.targetProfile).map(
    ({ item, index }) => ({
      ...item,
      _id: stableId("target", importId, index),
      contractId,
      projectId,
      status:
        item.status === "HUMAN_CONFIRMED" ? "HUMAN_CONFIRMED" : "CONFIRMED",
      confirmedAt: now,
      confirmedBy: actor._id,
      version: 1,
      createdAt: now,
      createdBy: actor._id,
    }),
  );
  const contractControls = buildContractControlRecords({
    proposal,
    importId,
    contractId,
    projectId,
    actorId: actor._id,
    now,
  });
  const finance = buildFinancialSummaryRecords({
    proposal,
    importId,
    contractId,
    projectId,
    actorId: actor._id,
    now,
  });
  const workbookDefinition = {
    _id: stableId("workbook", importId, 0),
    importId,
    contractId,
    projectId,
    modules: [
      "summary",
      "obligations",
      "plan",
      ...(commitments.length ? ["events"] : []),
      ...(proposal.reporting?.modules || []).filter(Boolean),
      "outputs",
      "evidence",
      "finance",
      "performance",
    ].filter((value, index, values) => values.indexOf(value) === index),
    adapter: "dynamic-v1",
    version: 1,
    createdAt: now,
    createdBy: actor._id,
  };
  const outbox = {
    _id: stableId("outbox", importId, 0),
    idempotencyKey: `${importId}:materialized:1`,
    type: "contract.materialized",
    aggregateId: contractId,
    payload: { importId, contractId, projectId },
    status: "PENDING",
    createdAt: now,
  };

  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      await db
        .collection("contracts")
        .replaceOne({ _id: contractId }, contract, { upsert: true, session });
      await db
        .collection("projects")
        .replaceOne({ _id: projectId }, project, { upsert: true, session });
      await replaceMany(
        db.collection("contractObligations"),
        obligations,
        session,
      );
      await replaceMany(
        db.collection("eventCommitments"),
        commitments,
        session,
      );
      await replaceMany(db.collection("events"), events, session);
      await replaceMany(db.collection("projectPlanItems"), plans, session);
      await replaceMany(db.collection("outputs"), outputs, session);
      await replaceMany(
        db.collection("projectTargetProfiles"),
        targetProfile,
        session,
      );
      await replaceMany(
        db.collection("projectContractControls"),
        contractControls,
        session,
      );
      await replaceMany(db.collection("financialSummaries"), finance, session);
      await db
        .collection("workbookDefinitions")
        .replaceOne({ _id: workbookDefinition._id }, workbookDefinition, {
          upsert: true,
          session,
        });
      await db
        .collection("outboxEvents")
        .replaceOne({ _id: outbox._id }, outbox, { upsert: true, session });
      await db.collection("contractImports").updateOne(
        { _id: importId, state: "APPROVED" },
        {
          $set: {
            state: "ACTIVE",
            contractId,
            projectId,
            materializedAt: now,
            updatedAt: now,
          },
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  await publishOutboxEvent(db, outbox._id);
  return { contractId, projectId };
}
