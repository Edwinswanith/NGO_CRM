import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { put } from "@vercel/blob";
import { canAction, can } from "./catalog.mjs";
import {
  buildReschedulePreview,
  calculateCriticalPath,
  evaluateEventCompletion,
  getCriticalPathProjection,
  normalizePlanOwnership,
} from "./delivery-intelligence.mjs";
import { buildWorkbookProjection } from "./workbook-service.mjs";
import {
  buildWorkbookBuffer,
  inspectWorkbookBuffer,
  validateWorkbookProjection,
} from "./workbook-export.mjs";
import { actorFrom, recordAudit } from "./request-context.mjs";
import { publishOutboxEvent } from "./outbox.mjs";

const id = z.string().trim().min(2).max(160);
const dateish = z
  .union([z.string(), z.date()])
  .transform((value) => new Date(value))
  .refine((value) => !Number.isNaN(value.valueOf()), "Date is not valid");
const workbookFieldSchemas = {
  project: {
    name: z.string().trim().min(2).max(300),
    description: z.string().trim().max(5000),
    managerId: id,
    startDate: dateish,
    dueDate: dateish,
    health: z.enum(["On track", "Watch", "At risk", "Blocked"]),
    priority: z.enum(["Low", "Medium", "High", "Critical"]),
  },
  event: {
    name: z.string().trim().min(2).max(300),
    ownerId: id,
    startDate: dateish,
    venue: z.string().trim().min(2).max(300),
    capacity: z.number().int().nonnegative(),
  },
  output: {
    name: z.string().trim().min(2).max(300),
    quantity: z.number().nonnegative(),
    reportingPeriod: z.string().trim().min(1).max(120),
  },
  planItem: {
    name: z.string().trim().min(2).max(300),
    ownerId: id,
    status: z.enum([
      "Planned",
      "In progress",
      "At risk",
      "Blocked",
      "Complete",
    ]),
    progress: z.number().min(0).max(100),
  },
  financialSummary: {
    budget: z.number().nonnegative().nullable(),
    actual: z.number().nonnegative().nullable(),
    forecast: z.number().nonnegative().nullable(),
    status: z.enum(["Pending approval", "Approved", "Rejected"]),
  },
};
const planSchema = z
  .object({
    name: z.string().trim().min(2).max(300),
    kind: z.enum([
      "Workstream",
      "Deliverable",
      "Activity",
      "Recurring process",
      "Control",
      "External dependency",
      "Milestone",
    ]),
    workstream: z.string().trim().min(1).max(160),
    ownerId: id,
    startDate: dateish,
    endDate: dateish,
    status: z.enum([
      "Planned",
      "In progress",
      "At risk",
      "Blocked",
      "Complete",
    ]),
    progress: z.number().min(0).max(100),
    dependencyIds: z.array(id).max(50).default([]),
    reportable: z.boolean().default(true),
    weight: z.number().positive().max(100).default(1),
    obligationId: id.nullish(),
    linkedRecordType: z
      .enum(["event", "eventCommitment", "output", "report"])
      .nullish(),
    linkedRecordId: id.nullish(),
    dateBasis: z
      .enum([
        "EXACT",
        "ESTIMATED",
        "SOURCE_RELATIVE",
        "PROPOSED_WINDOW",
        "HUMAN_REQUIRED",
        "USER_CONFIRMED",
        "USER_SET",
      ])
      .default("USER_SET"),
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .refine((value) => value.endDate >= value.startDate, {
    path: ["endDate"],
    message: "End date cannot be before start date",
  });
const rescheduleSchema = z
  .object({
    itemId: id,
    startDate: dateish,
    endDate: dateish,
    shiftDependants: z.boolean().default(false),
  })
  .refine((value) => value.endDate >= value.startDate, {
    path: ["endDate"],
    message: "End date cannot be before start date",
  });
const submittedPlanDate = z
  .string()
  .trim()
  .min(10)
  .max(40)
  .refine((value) => !Number.isNaN(new Date(value).valueOf()), "Invalid date");
const submittedRescheduleChangeSchema = z
  .object({
    id,
    from: z
      .object({ startDate: submittedPlanDate, endDate: submittedPlanDate })
      .strict(),
    to: z
      .object({ startDate: submittedPlanDate, endDate: submittedPlanDate })
      .strict(),
  })
  .strict();
const commitmentSchema = z.object({
  name: z.string().trim().min(2).max(300),
  targetCount: z.number().int().nonnegative(),
  participantTarget: z.number().int().nonnegative().nullish(),
  startDate: dateish.nullish(),
  endDate: dateish.nullish(),
  evidenceRequirements: z
    .array(z.string().trim().min(1).max(120))
    .max(20)
    .default([]),
  obligationId: id.nullish(),
});
const attendanceSchema = z
  .object({
    registrations: z.number().int().nonnegative(),
    attended: z.number().int().nonnegative(),
    noShows: z.number().int().nonnegative(),
    organisationsRepresented: z.number().int().nonnegative(),
    breakdowns: z.record(z.string(), z.number().nonnegative()).default({}),
    expectedVersion: z.number().int().nonnegative(),
  })
  .refine((value) => value.attended + value.noShows <= value.registrations, {
    message: "Attendance and no-shows cannot exceed registrations",
  });
const eventPatchSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  projectId: id.optional(),
  name: z.string().trim().min(2).max(300).optional(),
  ownerId: id.optional(),
  startDate: dateish.optional(),
  endDate: dateish.optional(),
  venue: z.string().trim().min(2).max(300).optional(),
  capacity: z.number().int().nonnegative().optional(),
  status: z
    .enum([
      "CONTRACT_REQUIREMENT",
      "PLANNING",
      "SCHEDULED",
      "REGISTRATION_OPEN",
      "DELIVERED",
    ])
    .optional(),
  trackingMode: z.enum(["AGGREGATE", "PERSON_LEVEL"]).optional(),
  trackingReason: z.string().trim().min(12).max(1000).optional(),
});
const eventStatusTransitions = {
  CONTRACT_REQUIREMENT: ["PLANNING"],
  PLANNING: ["SCHEDULED"],
  SCHEDULED: ["PLANNING", "REGISTRATION_OPEN", "DELIVERED"],
  REGISTRATION_OPEN: ["SCHEDULED", "DELIVERED"],
  DELIVERED: [],
  EVIDENCE_PENDING: [],
  VERIFIED_COMPLETE: [],
};

const legacyEventStatus = {
  Planning: "PLANNING",
  "Registration open": "REGISTRATION_OPEN",
  Completed: "VERIFIED_COMPLETE",
  "At risk": "PLANNING",
};

function normalizeEventStatus(status) {
  return legacyEventStatus[status] || status || "PLANNING";
}

async function projectPlanItems(db, project) {
  const items = await db
    .collection("projectPlanItems")
    .find({ projectId: project._id, archived: { $ne: true } })
    .sort({ startDate: 1, endDate: 1 })
    .toArray();
  if (items.length)
    return items.map((item) => normalizePlanOwnership(item, project));
  return (project.planItems || []).map((item) =>
    normalizePlanOwnership(
      {
        ...item,
        _id: item.id,
        projectId: project._id,
        legacy: true,
      },
      project,
    ),
  );
}

function assertAcyclic(items) {
  calculateCriticalPath(
    items.map((item) => ({ ...item, id: item._id || item.id })),
  );
}

async function updateProjectPlanSummary(db, projectId) {
  const items = await db
    .collection("projectPlanItems")
    .find({ projectId, archived: { $ne: true } })
    .toArray();
  const delivery = items.filter((item) => item.kind !== "Milestone");
  const progress = delivery.length
    ? Math.round(
        delivery.reduce(
          (total, item) => total + Number(item.progress || 0),
          0,
        ) / delivery.length,
      )
    : 0;
  const planHealth = items.some((item) => item.status === "Blocked")
    ? "Blocked"
    : items.some((item) => item.status === "At risk")
      ? "At risk"
      : "On track";
  await db
    .collection("projects")
    .updateOne(
      { _id: projectId },
      { $set: { progress, planHealth, updatedAt: new Date() } },
    );
}

async function requireProjectWriter(req, res, db) {
  const actor = await actorFrom(req, db);
  if (!can(actor.role, "write", "projects")) {
    res.status(403).json({ error: "Not permitted to manage project delivery" });
    return null;
  }
  return actor;
}

async function workbookInput(db, projectId) {
  const project = await db
    .collection("projects")
    .findOne({ _id: projectId, archived: { $ne: true } });
  if (!project) return null;
  const [
    obligations,
    planItems,
    events,
    attendance,
    outputs,
    evidence,
    finance,
    commitments,
    tasks,
    targetProfile,
    contractControls,
  ] = await Promise.all([
    db
      .collection("contractObligations")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    projectPlanItems(db, project),
    db
      .collection("events")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    db.collection("eventAttendanceSummaries").find({ projectId }).toArray(),
    db
      .collection("outputs")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    db
      .collection("evidence")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    db
      .collection("financialSummaries")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    db
      .collection("eventCommitments")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    db
      .collection("tasks")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    db
      .collection("projectTargetProfiles")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
    db
      .collection("projectContractControls")
      .find({ projectId, archived: { $ne: true } })
      .toArray(),
  ]);
  const organisationIds = [
    project.organisationId,
    ...outputs.map((output) => output.organisationId),
  ].filter(Boolean);
  const enterprises = organisationIds.length
    ? await db
        .collection("organisations")
        .find({
          _id: { $in: [...new Set(organisationIds)] },
          archived: { $ne: true },
        })
        .toArray()
    : [];
  return {
    project,
    obligations,
    planItems,
    events,
    attendance,
    outputs,
    evidence,
    finance,
    commitments,
    tasks,
    targetProfile,
    contractControls,
    enterprises,
  };
}

export function createDeliveryRouter(db) {
  const router = express.Router();

  router.get("/events/:id", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "events"))
      return res.status(403).json({ error: "Not permitted" });
    const event = await db
      .collection("events")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!event) return res.status(404).json({ error: "Event not found" });
    res.json({
      data: {
        ...event,
        status: normalizeEventStatus(event.status),
        trackingMode: event.trackingMode || "AGGREGATE",
        version: Number(event.version || 0),
      },
    });
  });

  router.get("/projects/:id/plan-items", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "projects"))
      return res.status(403).json({ error: "Not permitted" });
    const project = await db
      .collection("projects")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const data = await projectPlanItems(db, project);
    const baseline = await db
      .collection("projectPlanBaselines")
      .find({ projectId: project._id })
      .sort({ version: -1 })
      .limit(1)
      .next();
    const criticalPath = getCriticalPathProjection(
      data.map((item) => ({ ...item, id: item._id || item.id })),
      baseline,
    );
    res.json({
      data,
      meta: {
        criticalPathIds: criticalPath.ids,
        criticalPathStatus: criticalPath.status,
        baseline,
      },
    });
  });

  router.get("/projects/:id/plan-intelligence", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "projects"))
      return res.status(403).json({ error: "Not permitted" });
    const project = await db
      .collection("projects")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const [targetProfile, contractControls, manifest] = await Promise.all([
      db
        .collection("projectTargetProfiles")
        .find({ projectId: project._id, archived: { $ne: true } })
        .sort({ metricType: 1, metric: 1 })
        .toArray(),
      db
        .collection("projectContractControls")
        .find({ projectId: project._id, archived: { $ne: true } })
        .sort({ category: 1, title: 1 })
        .toArray(),
      project.contractImportId
        ? db
            .collection("contractSourceManifests")
            .findOne({ importId: project.contractImportId })
        : null,
    ]);
    res.json({
      data: { targetProfile, contractControls },
      meta: {
        sourcePackage: manifest
          ? {
              status: manifest.complete ? "COMPLETE" : "PARTIAL",
              uploadedAssetCount: manifest.uploadedAssetCount,
              embeddedAssetCount: manifest.embeddedAssetCount,
              unreadableEmbeddedObjectCount:
                manifest.unreadableEmbeddedObjectCount,
            }
          : null,
      },
    });
  });

  router.post("/projects/:id/plan-items", async (req, res) => {
    const actor = await requireProjectWriter(req, res, db);
    if (!actor) return;
    const project = await db
      .collection("projects")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const input = planSchema.parse(req.body);
    const existing = await projectPlanItems(db, project);
    const knownIds = new Set(existing.map((item) => item._id || item.id));
    const missing = input.dependencyIds.find(
      (dependencyId) => !knownIds.has(dependencyId),
    );
    if (missing)
      return res.status(400).json({ error: `Unknown dependency ${missing}` });
    const now = new Date();
    const record = {
      _id: `plan-${randomUUID()}`,
      ...input,
      expectedVersion: undefined,
      projectId: project._id,
      ownerAssignmentBasis: "HUMAN_ASSIGNED",
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor._id,
    };
    assertAcyclic([...existing, record]);
    await db.collection("projectPlanItems").insertOne(record);
    await updateProjectPlanSummary(db, project._id);
    res.status(201).json({ data: record });
  });

  router.patch("/projects/:id/plan-items/:itemId", async (req, res) => {
    const actor = await requireProjectWriter(req, res, db);
    if (!actor) return;
    const input = planSchema.parse(req.body);
    const existing = await db.collection("projectPlanItems").findOne({
      _id: req.params.itemId,
      projectId: req.params.id,
      archived: { $ne: true },
    });
    if (!existing)
      return res.status(404).json({ error: "Plan item not found" });
    if (input.expectedVersion !== existing.version)
      return res
        .status(409)
        .json({ error: "Plan item changed; reload before saving" });
    const all = await db
      .collection("projectPlanItems")
      .find({ projectId: req.params.id, archived: { $ne: true } })
      .toArray();
    if (
      existing.linkedRecordType === "event" &&
      (input.startDate.valueOf() !== new Date(existing.startDate).valueOf() ||
        input.endDate.valueOf() !== new Date(existing.endDate).valueOf())
    )
      return res.status(409).json({
        error:
          "Event dates are owned by the event record; use the schedule impact review",
      });
    const candidate = { ...existing, ...input, version: existing.version + 1 };
    assertAcyclic(
      all.map((item) => (item._id === existing._id ? candidate : item)),
    );
    const result = await db.collection("projectPlanItems").findOneAndUpdate(
      { _id: existing._id, version: existing.version },
      {
        $set: {
          ...input,
          expectedVersion: undefined,
          ownerAssignmentBasis: "HUMAN_ASSIGNED",
          updatedAt: new Date(),
          updatedBy: actor._id,
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    await updateProjectPlanSummary(db, req.params.id);
    res.json({ data: result });
  });

  router.delete("/projects/:id/plan-items/:itemId", async (req, res) => {
    const actor = await requireProjectWriter(req, res, db);
    if (!actor) return;
    const dependant = await db.collection("projectPlanItems").findOne({
      projectId: req.params.id,
      dependencyIds: req.params.itemId,
      archived: { $ne: true },
    });
    if (dependant)
      return res.status(409).json({
        error: "Remove downstream dependencies before deleting this item",
      });
    const result = await db.collection("projectPlanItems").findOneAndUpdate(
      {
        _id: req.params.itemId,
        projectId: req.params.id,
        linkedRecordType: { $ne: "event" },
      },
      {
        $set: {
          archived: true,
          archivedAt: new Date(),
          archivedBy: actor._id,
        },
      },
      { returnDocument: "after" },
    );
    if (!result)
      return res
        .status(404)
        .json({ error: "Plan item not found or owned by another record" });
    await updateProjectPlanSummary(db, req.params.id);
    res.json({ data: result });
  });

  router.post(
    "/projects/:id/plan/actions/reschedule-preview",
    async (req, res) => {
      const actor = await requireProjectWriter(req, res, db);
      if (!actor) return;
      const input = rescheduleSchema.parse(req.body);
      const project = await db
        .collection("projects")
        .findOne({ _id: req.params.id });
      if (!project) return res.status(404).json({ error: "Project not found" });
      const items = await projectPlanItems(db, project);
      const preview = buildReschedulePreview(items, input);
      res.json({
        data: { ...preview, createdAt: new Date(), projectId: project._id },
      });
    },
  );

  router.post(
    "/projects/:id/plan/actions/apply-reschedule",
    async (req, res) => {
      const actor = await requireProjectWriter(req, res, db);
      if (!actor) return;
      const submitted = z
        .object({
          preview: z
            .object({
              projectId: id,
              createdAt: submittedPlanDate,
              itemId: id,
              deltaDays: z.number().int(),
              shiftDependants: z.boolean(),
              changes: z.array(submittedRescheduleChangeSchema).min(1).max(200),
            })
            .strict(),
        })
        .strict()
        .parse(req.body).preview;
      const items = await db
        .collection("projectPlanItems")
        .find({ projectId: req.params.id, archived: { $ne: true } })
        .toArray();
      const requested = submitted.changes.find(
        (change) => change.id === submitted.itemId,
      );
      if (!requested)
        return res
          .status(400)
          .json({ error: "Reschedule preview is incomplete" });
      const recomputed = buildReschedulePreview(items, {
        itemId: submitted.itemId,
        startDate: requested.to.startDate,
        endDate: requested.to.endDate,
        shiftDependants: submitted.shiftDependants,
      });
      if (
        JSON.stringify(recomputed.changes) !== JSON.stringify(submitted.changes)
      )
        return res
          .status(409)
          .json({ error: "The project plan changed; preview the move again" });
      const itemById = new Map(items.map((item) => [item._id, item]));
      const operations = recomputed.changes.map((change) => ({
        updateOne: {
          filter: {
            _id: change.id,
            projectId: req.params.id,
            startDate: new Date(change.from.startDate),
            endDate: new Date(change.from.endDate),
          },
          update: {
            $set: {
              startDate: new Date(change.to.startDate),
              endDate: new Date(change.to.endDate),
              dateBasis: "USER_SET",
              updatedAt: new Date(),
              updatedBy: actor._id,
            },
            $inc: { version: 1 },
          },
        },
      }));
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          for (const change of recomputed.changes) {
            const item = itemById.get(change.id);
            if (item?.linkedRecordType !== "event") continue;
            const eventResult = await db.collection("events").updateOne(
              {
                _id: item.linkedRecordId,
                projectId: req.params.id,
                archived: { $ne: true },
              },
              {
                $set: {
                  startDate: new Date(change.to.startDate),
                  endDate: new Date(change.to.endDate),
                  updatedAt: new Date(),
                  updatedBy: actor._id,
                },
                $inc: { version: 1 },
              },
              { session },
            );
            if (!eventResult.matchedCount)
              throw new Error("A linked event no longer exists");
          }
          const result = await db
            .collection("projectPlanItems")
            .bulkWrite(operations, { session });
          if (result.modifiedCount !== operations.length)
            throw new Error("The project plan changed; preview the move again");
        });
      } catch (error) {
        return res.status(409).json({ error: error.message });
      } finally {
        await session.endSession();
      }
      await updateProjectPlanSummary(db, req.params.id);
      res.json({ data: recomputed });
    },
  );

  router.post("/projects/:id/plan/actions/baseline", async (req, res) => {
    const actor = await requireProjectWriter(req, res, db);
    if (!actor) return;
    const note = z
      .object({ note: z.string().trim().min(8).max(1000) })
      .parse(req.body).note;
    const items = await db
      .collection("projectPlanItems")
      .find({ projectId: req.params.id, archived: { $ne: true } })
      .sort({ startDate: 1 })
      .toArray();
    if (!items.length)
      return res
        .status(409)
        .json({ error: "Add plan items before creating a baseline" });
    const version =
      (await db
        .collection("projectPlanBaselines")
        .countDocuments({ projectId: req.params.id })) + 1;
    const baseline = {
      _id: `baseline-${randomUUID()}`,
      projectId: req.params.id,
      version,
      note,
      immutable: true,
      items: items.map(
        ({
          _id,
          name,
          startDate,
          endDate,
          status,
          progress,
          dependencyIds,
          version: itemVersion,
        }) => ({
          _id,
          name,
          startDate,
          endDate,
          status,
          progress,
          dependencyIds,
          version: itemVersion,
        }),
      ),
      createdAt: new Date(),
      createdBy: actor._id,
    };
    await db.collection("projectPlanBaselines").insertOne(baseline);
    res.status(201).json({ data: baseline });
  });

  router.get("/projects/:id/event-commitments", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "events"))
      return res.status(403).json({ error: "Not permitted" });
    const data = await db
      .collection("eventCommitments")
      .find({ projectId: req.params.id, archived: { $ne: true } })
      .toArray();
    res.json({ data });
  });

  router.post("/projects/:id/event-commitments", async (req, res) => {
    const actor = await requireProjectWriter(req, res, db);
    if (!actor) return;
    const input = commitmentSchema.parse(req.body);
    const record = {
      _id: `commitment-${randomUUID()}`,
      projectId: req.params.id,
      ...input,
      status: "ACTIVE",
      scheduledCount: 0,
      deliveredCount: 0,
      cancelledCount: 0,
      version: 1,
      createdAt: new Date(),
      createdBy: actor._id,
    };
    await db.collection("eventCommitments").insertOne(record);
    res.status(201).json({ data: record });
  });

  router.post(
    "/projects/:id/event-commitments/:commitmentId/events",
    async (req, res) => {
      const actor = await actorFrom(req, db);
      if (!canAction(actor.role, "event.manageAttendance"))
        return res
          .status(403)
          .json({ error: "Not permitted to schedule events" });
      const input = z
        .object({
          name: z.string().trim().min(2).max(300),
          ownerId: id,
          startDate: dateish,
          endDate: dateish,
          venue: z.string().trim().min(2).max(300),
          capacity: z.number().int().nonnegative().default(0),
        })
        .refine((value) => value.endDate >= value.startDate, {
          path: ["endDate"],
          message: "End date cannot be before start date",
        })
        .parse(req.body);
      const commitment = await db.collection("eventCommitments").findOne({
        _id: req.params.commitmentId,
        projectId: req.params.id,
        status: "ACTIVE",
      });
      if (!commitment)
        return res.status(404).json({ error: "Event commitment not found" });
      if (commitment.scheduledCount >= commitment.targetCount)
        return res.status(409).json({
          error:
            "This commitment already has its target number of scheduled events",
        });
      const now = new Date();
      const eventId = `event-${randomUUID()}`;
      const event = {
        _id: eventId,
        projectId: req.params.id,
        contractId: commitment.contractId,
        commitmentId: commitment._id,
        obligationId: commitment.obligationId,
        evidenceRequirements: commitment.evidenceRequirements || [],
        ...input,
        type: "Contract event",
        status: "PLANNING",
        trackingMode: "AGGREGATE",
        version: 1,
        createdAt: now,
        createdBy: actor._id,
      };
      const planItem = {
        _id: `plan-${randomUUID()}`,
        projectId: req.params.id,
        contractId: commitment.contractId,
        obligationId: commitment.obligationId,
        name: event.name,
        kind: "Milestone",
        workstream: "Event delivery",
        ownerId: event.ownerId,
        startDate: event.startDate,
        endDate: event.endDate,
        status: "Planned",
        progress: 0,
        dependencyIds: [],
        reportable: true,
        weight: 1,
        linkedRecordType: "event",
        linkedRecordId: event._id,
        dateBasis: "USER_SET",
        sourceRefs: commitment.sourceRefs || [],
        version: 1,
        createdAt: now,
        createdBy: actor._id,
      };
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          await db.collection("events").insertOne(event, { session });
          await db
            .collection("projectPlanItems")
            .insertOne(planItem, { session });
          const commitmentUpdate = await db
            .collection("eventCommitments")
            .updateOne(
              { _id: commitment._id, version: commitment.version },
              {
                $inc: { scheduledCount: 1, version: 1 },
                $set: { updatedAt: now, updatedBy: actor._id },
              },
              { session },
            );
          if (!commitmentUpdate.matchedCount)
            throw new Error(
              "Event commitment changed; reload before scheduling",
            );
        });
      } finally {
        await session.endSession();
      }
      res.status(201).json({ data: event, planItem });
    },
  );

  router.patch("/events/:id", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "event.manageAttendance"))
      return res
        .status(403)
        .json({ error: "Not permitted to update this event" });
    const input = eventPatchSchema.parse(req.body);
    const existing = await db
      .collection("events")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!existing) return res.status(404).json({ error: "Event not found" });
    if (Number(existing.version || 0) !== input.expectedVersion)
      return res
        .status(409)
        .json({ error: "Event changed; reload before saving" });
    if (
      input.projectId &&
      existing.projectId &&
      input.projectId !== existing.projectId
    )
      return res.status(409).json({
        error:
          "An event cannot be moved between projects after it has been linked",
      });
    if (input.projectId) {
      const project = await db.collection("projects").findOne({
        _id: input.projectId,
        archived: { $ne: true },
      });
      if (!project)
        return res.status(400).json({
          error: "Select an active project for this event",
        });
    }
    const update = Object.fromEntries(
      Object.entries(input).filter(([key]) => key !== "expectedVersion"),
    );
    const currentStatus = normalizeEventStatus(existing.status);
    if (
      update.status &&
      update.status !== currentStatus &&
      !(eventStatusTransitions[currentStatus] || []).includes(update.status)
    )
      return res.status(409).json({
        error: `Event cannot move from ${currentStatus} to ${update.status}`,
      });
    if (currentStatus !== existing.status && !update.status)
      update.status = currentStatus;
    if (
      update.trackingMode === "PERSON_LEVEL" &&
      existing.trackingMode !== "PERSON_LEVEL" &&
      !update.trackingReason
    )
      return res.status(400).json({
        error: "Record the approved reason for person-level tracking",
      });
    if (
      update.trackingMode === "AGGREGATE" &&
      existing.trackingMode === "PERSON_LEVEL" &&
      (await db
        .collection("eventParticipants")
        .countDocuments({ eventId: existing._id })) > 0
    )
      return res.status(409).json({
        error:
          "Remove restricted participant records before returning to aggregate tracking",
      });
    const nextStart = update.startDate || existing.startDate;
    const nextEnd = update.endDate || existing.endDate || nextStart;
    if (nextEnd && nextStart && new Date(nextEnd) < new Date(nextStart))
      return res
        .status(400)
        .json({ error: "End date cannot be before start date" });
    if (update.startDate || update.endDate) {
      const linked = await db.collection("projectPlanItems").findOne({
        linkedRecordType: "event",
        linkedRecordId: existing._id,
        archived: { $ne: true },
      });
      if (linked) {
        const dependant = await db.collection("projectPlanItems").findOne({
          projectId: existing.projectId,
          dependencyIds: linked._id,
          archived: { $ne: true },
        });
        if (dependant)
          return res.status(409).json({
            error:
              "This event has dependent Gantt items; preview the date change from the project plan",
          });
      }
    }
    const session = db.client.startSession();
    let result;
    try {
      await session.withTransaction(async () => {
        result = await db.collection("events").findOneAndUpdate(
          { _id: existing._id, version: existing.version },
          {
            $set: { ...update, updatedAt: new Date(), updatedBy: actor._id },
            $inc: { version: 1 },
          },
          { returnDocument: "after", session },
        );
        if (!result) throw new Error("Event changed; reload before saving");
        await db.collection("projectPlanItems").updateMany(
          { linkedRecordType: "event", linkedRecordId: existing._id },
          {
            $set: {
              ...(update.name ? { name: update.name } : {}),
              ...(update.ownerId ? { ownerId: update.ownerId } : {}),
              ...(update.startDate ? { startDate: update.startDate } : {}),
              ...(update.endDate ? { endDate: update.endDate } : {}),
              ...(update.status
                ? {
                    status:
                      update.status === "PLANNING" ||
                      update.status === "SCHEDULED"
                        ? "Planned"
                        : "In progress",
                    progress: update.status === "DELIVERED" ? 90 : 0,
                  }
                : {}),
              updatedAt: new Date(),
              updatedBy: actor._id,
            },
            $inc: { version: 1 },
          },
          { session },
        );
        if (update.projectId)
          await db
            .collection("eventAttendanceSummaries")
            .updateMany(
              { eventId: existing._id },
              { $set: { projectId: update.projectId, updatedAt: new Date() } },
              { session },
            );
      });
    } catch (error) {
      return res.status(409).json({ error: error.message });
    } finally {
      await session.endSession();
    }
    res.json({ data: result });
  });

  router.put("/events/:id/attendance-summary", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "event.manageAttendance"))
      return res
        .status(403)
        .json({ error: "Not permitted to manage attendance" });
    const input = attendanceSchema.parse(req.body);
    const event = await db
      .collection("events")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!event) return res.status(404).json({ error: "Event not found" });
    const existing = await db
      .collection("eventAttendanceSummaries")
      .findOne({ eventId: event._id });
    if (Number(existing?.version || 0) !== input.expectedVersion)
      return res
        .status(409)
        .json({ error: "Attendance changed; reload before saving" });
    const record = {
      _id: existing?._id || `attendance-${randomUUID()}`,
      eventId: event._id,
      projectId: event.projectId,
      registrations: input.registrations,
      attended: input.attended,
      noShows: input.noShows,
      organisationsRepresented: input.organisationsRepresented,
      breakdowns: input.breakdowns,
      version: Number(existing?.version || 0) + 1,
      updatedAt: new Date(),
      updatedBy: actor._id,
      createdAt: existing?.createdAt || new Date(),
      createdBy: existing?.createdBy || actor._id,
    };
    await db
      .collection("eventAttendanceSummaries")
      .replaceOne({ eventId: event._id }, record, { upsert: true });
    res.json({ data: record });
  });

  router.get("/events/:id/attendance-summary", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "events"))
      return res.status(403).json({ error: "Not permitted" });
    let data = await db
      .collection("eventAttendanceSummaries")
      .findOne({ eventId: req.params.id });
    if (!data) {
      const event = await db.collection("events").findOne(
        { _id: req.params.id, archived: { $ne: true } },
        {
          projection: {
            projectId: 1,
            registrations: 1,
            attended: 1,
            noShows: 1,
            organisationsRepresented: 1,
          },
        },
      );
      if (!event) return res.status(404).json({ error: "Event not found" });
      data = {
        eventId: event._id,
        projectId: event.projectId || null,
        registrations: Number(event.registrations || 0),
        attended: Number(event.attended || 0),
        noShows: Number(event.noShows || 0),
        organisationsRepresented: Number(event.organisationsRepresented || 0),
        breakdowns: {},
        version: 0,
        migratedFromLegacy: true,
      };
    }
    res.json({ data });
  });

  router.get("/events/:id/assets", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (
      ![
        "programme_manager",
        "events_manager",
        "impact_officer",
        "platform_admin",
      ].includes(actor.role)
    )
      return res.status(403).json({ error: "Not permitted" });
    const data = await db
      .collection("assets")
      .find(
        {
          ownerType: "event",
          ownerId: req.params.id,
          archived: { $ne: true },
        },
        {
          projection: {
            pathname: 0,
            checksum: 0,
            scan: 0,
          },
        },
      )
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ data });
  });

  router.get("/events/:id/participants", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (
      !["events_manager", "impact_officer", "platform_admin"].includes(
        actor.role,
      )
    )
      return res
        .status(403)
        .json({ error: "Not permitted to access participant details" });
    const data = await db
      .collection("eventParticipants")
      .find({ eventId: req.params.id })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ data });
  });

  router.post("/events/:id/participants", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!["events_manager", "platform_admin"].includes(actor.role))
      return res.status(403).json({ error: "Not permitted" });
    const event = await db
      .collection("events")
      .findOne({ _id: req.params.id, trackingMode: "PERSON_LEVEL" });
    if (!event)
      return res
        .status(409)
        .json({ error: "Person-level tracking is not enabled for this event" });
    const input = z
      .object({
        name: z.string().trim().min(2).max(200),
        email: z.string().email().max(300).optional(),
        attended: z.boolean(),
        lawfulBasis: z.string().trim().min(2).max(200),
        publicationConsent: z.boolean().default(false),
      })
      .parse(req.body);
    const participant = {
      _id: `participant-${randomUUID()}`,
      eventId: event._id,
      projectId: event.projectId,
      ...input,
      createdAt: new Date(),
      createdBy: actor._id,
    };
    await db.collection("eventParticipants").insertOne(participant);
    res.status(201).json({ data: participant });
  });

  router.delete("/events/:id/participants/:participantId", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!["events_manager", "platform_admin"].includes(actor.role))
      return res.status(403).json({ error: "Not permitted" });
    const result = await db
      .collection("eventParticipants")
      .deleteOne({ _id: req.params.participantId, eventId: req.params.id });
    if (!result.deletedCount)
      return res.status(404).json({ error: "Participant not found" });
    res.status(204).end();
  });

  router.post("/events/:id/assets", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "event.manageAttendance"))
      return res.status(403).json({ error: "Not permitted" });
    const assetId = z.object({ assetId: id }).parse(req.body).assetId;
    const event = await db.collection("events").findOne({
      _id: req.params.id,
      archived: { $ne: true },
    });
    if (!event) return res.status(404).json({ error: "Event not found" });
    const result = await db.collection("assets").findOneAndUpdate(
      {
        _id: assetId,
        ownerType: "event",
        ownerId: event._id,
        purpose: {
          $in: ["EVENT_PHOTO", "EVENT_ATTENDANCE", "EVENT_FEEDBACK"],
        },
        quarantineStatus: "CLEAN",
        ...(actor.role === "platform_admin" ? {} : { createdBy: actor._id }),
      },
      {
        $set: { updatedAt: new Date(), updatedBy: actor._id },
        $addToSet: { linkedRecords: { type: "event", id: req.params.id } },
      },
      { returnDocument: "after" },
    );
    if (!result)
      return res.status(409).json({ error: "Only clean assets can be linked" });
    res.json({ data: result });
  });

  router.post("/events/:id/actions/complete", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (
      !canAction(actor.role, "event.manageAttendance") &&
      actor.role !== "impact_officer"
    )
      return res
        .status(403)
        .json({ error: "Not permitted to complete this event" });
    const input = z
      .object({ exception: z.string().trim().min(12).max(1500).optional() })
      .parse(req.body);
    const event = await db
      .collection("events")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!event) return res.status(404).json({ error: "Event not found" });
    if (!event.projectId)
      return res.status(409).json({
        error: "Link this event to a project before completing it",
      });
    if (!["DELIVERED", "EVIDENCE_PENDING"].includes(event.status))
      return res.status(409).json({
        error: "Mark the event as delivered before completing evidence checks",
      });
    const [attendance, storedAssets] = await Promise.all([
      db.collection("eventAttendanceSummaries").findOne({ eventId: event._id }),
      db
        .collection("assets")
        .find({
          ownerType: "event",
          ownerId: event._id,
          archived: { $ne: true },
        })
        .toArray(),
    ]);
    const evaluation = evaluateEventCompletion(
      event,
      attendance || {},
      storedAssets.map((asset) => ({
        type: asset.purpose,
        status:
          asset.evidenceStatus === "VERIFIED"
            ? "Verified"
            : asset.evidenceStatus,
      })),
    );
    const nonEvidenceBlockers = evaluation.blockers.filter(
      (blocker) => !blocker.startsWith("Upload and verify "),
    );
    if (input.exception && nonEvidenceBlockers.length)
      return res.status(409).json({
        error:
          "An evidence exception cannot override missing owner, date, venue or attendance controls",
        blockers: nonEvidenceBlockers,
      });
    if (
      !evaluation.ready &&
      !(input.exception && actor.role === "impact_officer")
    )
      return res.status(409).json({
        error: "Event completion requirements are not met",
        blockers: evaluation.blockers,
      });
    const status = evaluation.ready ? "VERIFIED_COMPLETE" : "EVIDENCE_PENDING";
    const result = await db.collection("events").findOneAndUpdate(
      { _id: event._id, status: { $ne: "VERIFIED_COMPLETE" } },
      {
        $set: {
          status,
          completionException: input.exception || null,
          completedAt: new Date(),
          completedBy: actor._id,
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!result && event.status === "VERIFIED_COMPLETE")
      return res.json({ data: event, evaluation });
    if (status === "VERIFIED_COMPLETE" && event.commitmentId) {
      const deliveredCount = await db.collection("events").countDocuments({
        commitmentId: event.commitmentId,
        status: "VERIFIED_COMPLETE",
      });
      await db.collection("eventCommitments").updateOne(
        { _id: event.commitmentId },
        {
          $set: { deliveredCount, updatedAt: new Date() },
          $inc: { version: 1 },
        },
      );
    }
    await db.collection("projectPlanItems").updateMany(
      { linkedRecordType: "event", linkedRecordId: event._id },
      {
        $set: {
          status: status === "VERIFIED_COMPLETE" ? "Complete" : "At risk",
          progress: status === "VERIFIED_COMPLETE" ? 100 : 90,
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
    );
    const outboxId = `outbox-${randomUUID()}`;
    const outboxResult = await db.collection("outboxEvents").updateOne(
      {
        idempotencyKey: `event:${event._id}:completed:${result?.version || event.version}`,
      },
      {
        $setOnInsert: {
          _id: outboxId,
          type: "event.completed",
          aggregateId: event._id,
          projectId: event.projectId,
          payload: { eventId: event._id, projectId: event.projectId, status },
          status: "PENDING",
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );
    if (outboxResult.upsertedId)
      await publishOutboxEvent(db, outboxResult.upsertedId);
    res.json({ data: result, evaluation });
  });

  router.get("/projects/:id/workbook", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "projects"))
      return res.status(403).json({ error: "Not permitted" });
    const input = await workbookInput(db, req.params.id);
    if (!input) return res.status(404).json({ error: "Project not found" });
    res.json({ data: buildWorkbookProjection(input) });
  });

  router.patch("/projects/:id/workbook/cells", async (req, res) => {
    const actor = await actorFrom(req, db);
    const input = z
      .object({
        recordType: z.enum([
          "project",
          "event",
          "output",
          "planItem",
          "financialSummary",
        ]),
        recordId: id,
        fieldKey: z.string().trim().min(1).max(80),
        value: z.unknown(),
        expectedVersion: z.number().int().nonnegative(),
      })
      .parse(req.body);
    const collectionByRecordType = {
      project: "projects",
      event: "events",
      output: "outputs",
      planItem: "projectPlanItems",
      financialSummary: "financialSummaries",
    };
    const collection = collectionByRecordType[input.recordType];
    const fieldSchema = workbookFieldSchemas[input.recordType][input.fieldKey];
    if (!fieldSchema)
      return res
        .status(400)
        .json({ error: "This workbook field is not editable" });
    if (
      input.recordType === "financialSummary"
        ? !canAction(actor.role, "finance.approve")
        : !can(
            actor.role,
            "write",
            input.recordType === "event"
              ? "events"
              : input.recordType === "output"
                ? "outputs"
                : "projects",
          )
    )
      return res
        .status(403)
        .json({ error: "Not permitted to edit this workbook field" });
    const value = fieldSchema.parse(input.value);
    const existing = await db.collection(collection).findOne({
      _id: input.recordId,
      projectId: req.params.id,
      version: input.expectedVersion,
    });
    if (!existing)
      return res
        .status(409)
        .json({ error: "Record changed; reload the workbook before saving" });
    if (
      input.recordType === "financialSummary" &&
      input.fieldKey === "status" &&
      value === "Approved" &&
      (existing.budget == null || existing.actual == null)
    )
      return res.status(409).json({
        error: "Budget and actual expenditure are required before approval",
      });
    const eventEndDate =
      input.recordType === "event" && input.fieldKey === "startDate"
        ? new Date(
            value.valueOf() +
              Math.max(
                0,
                new Date(existing.endDate || existing.startDate).valueOf() -
                  new Date(existing.startDate).valueOf(),
              ),
          )
        : null;
    const now = new Date();
    const set = {
      [input.fieldKey]: value,
      ...(eventEndDate ? { endDate: eventEndDate } : {}),
      updatedAt: now,
      updatedBy: actor._id,
      ...(input.recordType === "financialSummary" &&
      input.fieldKey === "status" &&
      value === "Approved"
        ? { approvedAt: now, approvedBy: actor._id }
        : {}),
      ...(input.recordType === "financialSummary" &&
      ["budget", "actual"].includes(input.fieldKey)
        ? {
            variance:
              (input.fieldKey === "budget" ? value : existing.budget) != null &&
              (input.fieldKey === "actual" ? value : existing.actual) != null
                ? Number(
                    input.fieldKey === "budget" ? value : existing.budget,
                  ) -
                  Number(input.fieldKey === "actual" ? value : existing.actual)
                : null,
          }
        : {}),
      ...(input.recordType === "financialSummary" &&
      input.fieldKey === "status" &&
      value !== "Approved"
        ? { approvedAt: null, approvedBy: null }
        : {}),
    };
    const session = db.client.startSession();
    let result;
    try {
      await session.withTransaction(async () => {
        result = await db.collection(collection).findOneAndUpdate(
          {
            _id: input.recordId,
            projectId: req.params.id,
            version: input.expectedVersion,
          },
          { $set: set, $inc: { version: 1 } },
          { returnDocument: "after", session },
        );
        if (!result)
          throw new Error("Record changed; reload the workbook before saving");
        if (input.recordType === "event") {
          await db.collection("projectPlanItems").updateMany(
            { linkedRecordType: "event", linkedRecordId: existing._id },
            {
              $set: {
                ...(input.fieldKey === "name" ? { name: value } : {}),
                ...(input.fieldKey === "ownerId" ? { ownerId: value } : {}),
                ...(input.fieldKey === "startDate"
                  ? { startDate: value, endDate: eventEndDate }
                  : {}),
                updatedAt: now,
                updatedBy: actor._id,
              },
              $inc: { version: 1 },
            },
            { session },
          );
        }
        if (input.recordType === "financialSummary") {
          await recordAudit(
            db,
            actor,
            value === "Approved" && input.fieldKey === "status"
              ? "finance.approved"
              : "finance.summary.updated",
            "financialSummaries",
            existing._id,
            value === "Approved" && input.fieldKey === "status"
              ? "Financial reporting summary approved"
              : "Financial reporting summary updated",
            { field: input.fieldKey },
            { session },
          );
        }
      });
    } catch (error) {
      if (/Record changed/.test(error.message))
        return res.status(409).json({ error: error.message });
      throw error;
    } finally {
      await session.endSession();
    }
    if (!result)
      return res
        .status(409)
        .json({ error: "Record changed; reload the workbook before saving" });
    if (input.recordType === "planItem")
      await updateProjectPlanSummary(db, req.params.id);
    res.json({ data: result });
  });

  router.post("/projects/:id/workbook/exports", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "projects"))
      return res.status(403).json({ error: "Not permitted" });
    const adapter = z
      .object({ adapter: z.enum(["dynamic-v1", "medilink-ukspf-v1"]) })
      .parse(req.body).adapter;
    if (!process.env.BLOB_READ_WRITE_TOKEN)
      return res
        .status(503)
        .json({ error: "Private export storage is not configured" });
    const input = await workbookInput(db, req.params.id);
    if (!input) return res.status(404).json({ error: "Project not found" });
    const job = {
      _id: `export-${randomUUID()}`,
      projectId: req.params.id,
      type: "WORKBOOK",
      adapter,
      status: "RUNNING",
      createdAt: new Date(),
      createdBy: actor._id,
    };
    await db.collection("exportJobs").insertOne(job);
    const projection = buildWorkbookProjection(input);
    const reconciliationErrors = validateWorkbookProjection(projection);
    if (reconciliationErrors.length) {
      await db.collection("exportJobs").updateOne(
        { _id: job._id },
        {
          $set: {
            status: "FAILED_VALIDATION",
            validation: { errors: reconciliationErrors, externalLinks: [] },
            completedAt: new Date(),
          },
        },
      );
      return res.status(422).json({
        error: "Workbook source reconciliation failed",
        details: reconciliationErrors,
      });
    }
    const buffer = await buildWorkbookBuffer(projection, { adapter });
    const inspection = await inspectWorkbookBuffer(buffer);
    if (inspection.errors.length || inspection.externalLinks.length) {
      await db.collection("exportJobs").updateOne(
        { _id: job._id },
        {
          $set: {
            status: "FAILED_VALIDATION",
            validation: inspection,
            completedAt: new Date(),
          },
        },
      );
      return res
        .status(422)
        .json({ error: "Workbook validation failed", details: inspection });
    }
    const pathname = `projects/${req.params.id}/workbook/${job._id}.xlsx`;
    await put(pathname, buffer, {
      access: "private",
      token: process.env.BLOB_READ_WRITE_TOKEN,
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      addRandomSuffix: false,
    });
    const asset = {
      _id: `asset-${randomUUID()}`,
      pathname,
      name: `${input.project.name}-${adapter}.xlsx`,
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: buffer.length,
      purpose: "WORKBOOK_EXPORT",
      confidentiality: "RESTRICTED",
      ownerType: "project",
      ownerId: req.params.id,
      quarantineStatus: "CLEAN",
      evidenceStatus: "GENERATED",
      createdAt: new Date(),
      createdBy: actor._id,
      version: 1,
    };
    await Promise.all([
      db.collection("assets").insertOne(asset),
      db.collection("exportJobs").updateOne(
        { _id: job._id },
        {
          $set: {
            status: "COMPLETED",
            assetId: asset._id,
            validation: inspection,
            completedAt: new Date(),
          },
        },
      ),
    ]);
    res
      .status(202)
      .json({ data: { ...job, status: "COMPLETED", assetId: asset._id } });
  });

  router.get("/export-jobs/:id", async (req, res) => {
    const actor = await actorFrom(req, db);
    const job = await db
      .collection("exportJobs")
      .findOne({ _id: req.params.id });
    if (!job) return res.status(404).json({ error: "Export job not found" });
    if (job.createdBy !== actor._id && actor.role !== "platform_admin")
      return res.status(403).json({ error: "Not permitted" });
    res.json({ data: job });
  });

  return router;
}
