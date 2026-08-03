import express from "express";
import { randomUUID } from "node:crypto";
import { resourceCatalog, resourceNames, can } from "./catalog.mjs";
import { validateCreate, validatePatch } from "./validation.mjs";

const escapeRegex = (value = "") =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const idFor = (resource) => `${resource.slice(0, 4)}-${randomUUID()}`;

function cleanForWrite(value) {
  if (Array.isArray(value)) return value.map(cleanForWrite);
  if (!value || typeof value !== "object" || value instanceof Date)
    return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !["_id", "seedTag"].includes(key))
      .map(([key, item]) => [key, cleanForWrite(item)]),
  );
}

async function actorFrom(req, db) {
  const userId = req.header("x-user-id") || "usr-maya";
  return (
    (await db.collection("users").findOne({ _id: userId })) ||
    (await db.collection("users").findOne({ _id: "usr-maya" }))
  );
}

async function recordAudit(
  db,
  actor,
  action,
  resource,
  resourceId,
  summary,
  details = {},
) {
  await db.collection("auditEvents").insertOne({
    _id: `audit-${randomUUID()}`,
    actorId: actor?._id ?? "system",
    action,
    resource,
    resourceId,
    summary,
    details,
    createdAt: new Date(),
  });
}

async function dashboard(db, userId) {
  const [
    projects,
    tasks,
    evidence,
    reports,
    memberships,
    events,
    organisations,
    programmes,
  ] = await Promise.all([
    db
      .collection("projects")
      .find({ archived: { $ne: true } })
      .sort({ dueDate: 1 })
      .toArray(),
    db
      .collection("tasks")
      .find({ archived: { $ne: true } })
      .sort({ dueDate: 1 })
      .toArray(),
    db
      .collection("evidence")
      .find({ archived: { $ne: true } })
      .toArray(),
    db
      .collection("reports")
      .find({ archived: { $ne: true } })
      .sort({ submissionDate: 1 })
      .toArray(),
    db
      .collection("memberships")
      .find({ archived: { $ne: true } })
      .toArray(),
    db
      .collection("events")
      .find({ archived: { $ne: true } })
      .sort({ startDate: 1 })
      .toArray(),
    db
      .collection("organisations")
      .find({ archived: { $ne: true } })
      .toArray(),
    db
      .collection("programmes")
      .find({ archived: { $ne: true } })
      .toArray(),
  ]);
  const myTasks = tasks.filter((task) => task.ownerId === userId);
  return {
    metrics: {
      activeProjects: projects.filter((item) => item.status === "In progress")
        .length,
      actionsDue: myTasks.filter((item) =>
        ["Due now", "In progress"].includes(item.status),
      ).length,
      evidenceBlockers: evidence.filter((item) => item.status !== "Verified")
        .length,
      reportsDue: reports.filter((item) => item.status !== "Approved").length,
      activeMembers: memberships.filter((item) => item.status === "Active")
        .length,
      upcomingEvents: events.filter((item) => item.status !== "Completed")
        .length,
      organisations: organisations.length,
      activeProgrammes: programmes.filter((item) => item.status === "Active")
        .length,
    },
    projects: projects.slice(0, 6),
    priorityWork: myTasks.slice(0, 6),
    reports: reports.slice(0, 4),
    events: events.slice(0, 4),
  };
}

export function createApiRouter(db) {
  const router = express.Router();

  router.get("/health", async (_req, res) => {
    await db.command({ ping: 1 });
    res.json({
      ok: true,
      database: db.databaseName,
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/session/personas", async (_req, res) => {
    const users = await db
      .collection("users")
      .find({})
      .sort({ name: 1 })
      .toArray();
    res.json({ data: users });
  });

  router.get("/dashboard", async (req, res) => {
    const actor = await actorFrom(req, db);
    res.json({ data: await dashboard(db, actor._id), actor });
  });

  router.get("/search", async (req, res) => {
    const q = String(req.query.q ?? "").trim();
    if (q.length < 2) return res.json({ data: [] });
    const regex = new RegExp(escapeRegex(q), "i");
    const targets = [
      "organisations",
      "projects",
      "tasks",
      "programmes",
      "reports",
      "events",
      "memberships",
      "outputs",
      "evidence",
    ];
    const groups = await Promise.all(
      targets.map(async (resource) => {
        const records = await db
          .collection(resource)
          .find({
            archived: { $ne: true },
            $or: [
              { name: regex },
              { title: regex },
              { code: regex },
              { sector: regex },
              { status: regex },
            ],
          })
          .limit(5)
          .toArray();
        return records.map((record) => ({ ...record, resource }));
      }),
    );
    res.json({ data: groups.flat() });
  });

  router.get("/:resource", async (req, res) => {
    const { resource } = req.params;
    if (!resourceNames.includes(resource))
      return res.status(404).json({ error: "Unknown resource" });
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", resource))
      return res.status(403).json({ error: "Not permitted" });

    const filter = { archived: { $ne: true } };
    for (const key of [
      "status",
      "ownerId",
      "managerId",
      "organisationId",
      "programmeId",
      "caseId",
      "projectId",
      "type",
      "sector",
    ]) {
      if (req.query[key]) filter[key] = req.query[key];
    }
    if (req.query.q) {
      const regex = new RegExp(escapeRegex(String(req.query.q)), "i");
      filter.$or = [
        { name: regex },
        { title: regex },
        { code: regex },
        { sector: regex },
        { status: regex },
      ];
    }
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const data = await db
      .collection(resource)
      .find(filter)
      .sort({ updatedAt: -1, createdAt: -1, name: 1 })
      .limit(limit)
      .toArray();
    res.json({
      data,
      meta: { count: data.length, resource: resourceCatalog[resource].label },
    });
  });

  router.post("/:resource", async (req, res) => {
    const { resource } = req.params;
    if (!resourceNames.includes(resource) || resourceCatalog[resource].readOnly)
      return res.status(404).json({ error: "Unknown or read-only resource" });
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "write", resource))
      return res.status(403).json({ error: "Not permitted" });
    const parsed = validateCreate(resource, req.body);
    const record = {
      _id: idFor(resource),
      ...cleanForWrite(parsed),
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: actor._id,
    };
    await db.collection(resource).insertOne(record);
    await recordAudit(
      db,
      actor,
      "record.created",
      resource,
      record._id,
      `${resourceCatalog[resource].label} record created`,
    );
    res.status(201).json({ data: record });
  });

  router.get("/:resource/:id", async (req, res) => {
    const { resource, id } = req.params;
    if (!resourceNames.includes(resource))
      return res.status(404).json({ error: "Unknown resource" });
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", resource))
      return res.status(403).json({ error: "Not permitted" });
    const data = await db
      .collection(resource)
      .findOne({ _id: id, archived: { $ne: true } });
    if (!data) return res.status(404).json({ error: "Record not found" });
    res.json({ data });
  });

  router.patch("/:resource/:id", async (req, res) => {
    const { resource, id } = req.params;
    if (!resourceNames.includes(resource) || resourceCatalog[resource].readOnly)
      return res.status(404).json({ error: "Unknown or read-only resource" });
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "write", resource))
      return res.status(403).json({ error: "Not permitted" });
    const patch = cleanForWrite(validatePatch(req.body));
    const result = await db
      .collection(resource)
      .findOneAndUpdate(
        { _id: id, archived: { $ne: true } },
        { $set: { ...patch, updatedAt: new Date(), updatedBy: actor._id } },
        { returnDocument: "after" },
      );
    if (!result) return res.status(404).json({ error: "Record not found" });
    await recordAudit(
      db,
      actor,
      "record.updated",
      resource,
      id,
      `${resourceCatalog[resource].label} record updated`,
      { fields: Object.keys(patch) },
    );
    res.json({ data: result });
  });

  router.delete("/:resource/:id", async (req, res) => {
    const { resource, id } = req.params;
    if (!resourceNames.includes(resource) || resourceCatalog[resource].readOnly)
      return res.status(404).json({ error: "Unknown or read-only resource" });
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "write", resource))
      return res.status(403).json({ error: "Not permitted" });
    const result = await db.collection(resource).findOneAndUpdate(
      { _id: id },
      {
        $set: {
          archived: true,
          archivedAt: new Date(),
          archivedBy: actor._id,
        },
      },
      { returnDocument: "after" },
    );
    if (!result) return res.status(404).json({ error: "Record not found" });
    await recordAudit(
      db,
      actor,
      "record.archived",
      resource,
      id,
      `${resourceCatalog[resource].label} record archived`,
    );
    res.json({ data: result });
  });

  router.post("/:resource/:id/actions/:action", async (req, res) => {
    const { resource, id, action } = req.params;
    const actor = await actorFrom(req, db);
    if (
      !resourceNames.includes(resource) ||
      !can(actor.role, "write", resource)
    )
      return res.status(403).json({ error: "Not permitted" });
    const collection = db.collection(resource);
    const existing = await collection.findOne({
      _id: id,
      archived: { $ne: true },
    });
    if (!existing) return res.status(404).json({ error: "Record not found" });

    let update;
    let summary;
    if (resource === "tasks" && action === "complete") {
      update = { status: "Completed", completedAt: new Date() };
      summary = "Task completed";
    } else if (resource === "evidence" && action === "verify") {
      update = {
        status: "Verified",
        verifiedAt: new Date(),
        verifiedBy: actor._id,
      };
      summary = "Evidence verified";
      if (existing.outputId)
        await db
          .collection("outputs")
          .updateOne(
            { _id: existing.outputId },
            { $set: { status: "Verified", updatedAt: new Date() } },
          );
    } else if (resource === "memberships" && action === "renew") {
      const renewalDate = new Date(existing.renewalDate);
      const nextRenewal = new Date(renewalDate);
      nextRenewal.setFullYear(nextRenewal.getFullYear() + 1);
      const previousPeriods = (existing.periods ?? []).map(
        (period, index, periods) =>
          index === periods.length - 1 && !period.endDate
            ? { ...period, endDate: renewalDate }
            : period,
      );
      const periods = [
        ...previousPeriods,
        {
          startDate: renewalDate,
          endDate: null,
          tier: req.body.tier || existing.tier,
        },
      ];
      update = {
        status: "Active",
        tier: req.body.tier || existing.tier,
        renewalNote: req.body.note || null,
        renewalDate: nextRenewal,
        invoiceStatus: "Pending",
        periods,
        renewedAt: new Date(),
        renewedBy: actor._id,
      };
      summary = "Membership renewed and a new period created";
    } else if (resource === "reports" && action === "approve") {
      if (existing.sections?.some((section) => section.blocker)) {
        return res.status(409).json({
          error: "Resolve all report readiness blockers before approval",
        });
      }
      update = {
        status: "Approved",
        approvedAt: new Date(),
        approvedBy: actor._id,
        version: (existing.version ?? 0) + 1,
      };
      summary = "Report approved by named reviewer";
    } else if (resource === "automations" && action === "toggle") {
      update = { status: existing.status === "Active" ? "Paused" : "Active" };
      summary = `Automation ${update.status.toLowerCase()}`;
    } else if (resource === "campaigns" && action === "approve") {
      update = {
        status: "Scheduled",
        approvedAt: new Date(),
        approvedBy: actor._id,
      };
      summary = "Campaign approved and scheduled";
    } else {
      return res.status(400).json({ error: "Unsupported action" });
    }

    const result = await collection.findOneAndUpdate(
      { _id: id },
      { $set: { ...update, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    await recordAudit(
      db,
      actor,
      `${resource}.${action}`,
      resource,
      id,
      summary,
      { previousStatus: existing.status, nextStatus: result.status },
    );
    res.json({ data: result, message: summary });
  });

  return router;
}
