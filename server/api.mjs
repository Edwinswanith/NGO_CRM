import express from "express";
import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import { resourceCatalog, resourceNames, can } from "./catalog.mjs";
import {
  validateCreate,
  validatePatch,
  validatePlanItem,
} from "./validation.mjs";
import {
  calculateReportReadiness,
  canApproveReport,
  generateReportSections,
  normaliseDraftSections,
  resolveReportSources,
  sourceDisplayName,
} from "./reporting.mjs";
import { actorFrom, recordAudit } from "./request-context.mjs";
import { createContractRouter } from "./contract-router.mjs";
import { demoPersonasEnabled, entraEnabled } from "./auth.mjs";
import { createAssetRouter } from "./assets.mjs";
import { createDeliveryRouter } from "./delivery-router.mjs";
import { createReportIntelligenceRouter } from "./report-intelligence-router.mjs";
import { createOutreachRouter } from "./outreach-router.mjs";

const escapeRegex = (value = "") =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const idFor = (resource) => `${resource.slice(0, 4)}-${randomUUID()}`;
const taskBoardStatuses = new Set([
  "Due now",
  "In progress",
  "Waiting",
  "Upcoming",
  "Completed",
]);

const projectLinkedCollections = [
  "contractObligations",
  "eventAttendanceSummaries",
  "eventCommitments",
  "eventParticipants",
  "events",
  "evidence",
  "exportJobs",
  "financialSummaries",
  "outreachImportJobs",
  "outputs",
  "projectCompanies",
  "projectContacts",
  "projectInteractions",
  "projectPlanItems",
  "reports",
  "supportActivities",
  "tasks",
  "workbookDefinitions",
];

async function archiveProjectHierarchy(db, project, actor) {
  const session = db.client.startSession();
  const archivedAt = new Date();
  const archivedCounts = {};
  let archivedProject;
  try {
    await session.withTransaction(async () => {
      archivedProject = await db.collection("projects").findOneAndUpdate(
        {
          _id: project._id,
          createdBy: actor._id,
          archived: { $ne: true },
        },
        {
          $set: {
            archived: true,
            archivedAt,
            archivedBy: actor._id,
            deletedAt: archivedAt,
            deletedBy: actor._id,
            updatedAt: archivedAt,
            updatedBy: actor._id,
          },
        },
        { returnDocument: "after", session },
      );
      if (!archivedProject) {
        const error = new Error(
          "The project changed before it could be deleted; reload and try again",
        );
        error.status = 409;
        throw error;
      }

      const eventIds = await db
        .collection("events")
        .find({ projectId: project._id }, { projection: { _id: 1 }, session })
        .map((record) => record._id)
        .toArray();
      const reportIds = await db
        .collection("reports")
        .find({ projectId: project._id }, { projection: { _id: 1 }, session })
        .map((record) => record._id)
        .toArray();
      const linkedArchive = {
        archived: true,
        archivedAt,
        archivedBy: actor._id,
        updatedAt: archivedAt,
        updatedBy: actor._id,
      };
      for (const collectionName of projectLinkedCollections) {
        const result = await db
          .collection(collectionName)
          .updateMany(
            { projectId: project._id, archived: { $ne: true } },
            { $set: linkedArchive },
            { session },
          );
        archivedCounts[collectionName] = result.modifiedCount;
      }

      const assetOwnerIds = [project._id, ...eventIds, ...reportIds];
      const assets = await db.collection("assets").updateMany(
        {
          ownerId: { $in: assetOwnerIds },
          archived: { $ne: true },
        },
        { $set: linkedArchive },
        { session },
      );
      archivedCounts.assets = assets.modifiedCount;

      await recordAudit(
        db,
        actor,
        "project.deleted",
        "projects",
        project._id,
        "Project deleted by its creator",
        { confirmationVerified: true, archivedCounts },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  return archivedProject;
}

function planDerivedFields(items = []) {
  const deliveryItems = items.filter((item) => item.kind !== "Milestone");
  const progress = deliveryItems.length
    ? Math.round(
        deliveryItems.reduce(
          (total, item) => total + Number(item.progress || 0),
          0,
        ) / deliveryItems.length,
      )
    : 0;
  const planHealth = !items.length
    ? "Watch"
    : items.some((item) => item.status === "Blocked")
      ? "Blocked"
      : items.some((item) => item.status === "At risk")
        ? "At risk"
        : "On track";
  const nextMilestone = items
    .filter((item) => item.kind === "Milestone" && item.status !== "Complete")
    .sort((a, b) => new Date(a.startDate) - new Date(b.startDate))[0];
  return {
    progress,
    planHealth,
    ...(nextMilestone
      ? {
          nextMilestone: nextMilestone.name,
          nextMilestoneDate: nextMilestone.startDate,
        }
      : {}),
  };
}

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

function reportFilename(report) {
  const safeName = String(report.name || "report")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return `${safeName || "report"}-v${report.version || 1}.pdf`;
}

function buildReportPdf(report, users, sources) {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({
      size: "A4",
      margin: 54,
      info: {
        Title: report.name,
        Author: "Connected Growth Lab",
        Subject: `${report.type} report for ${report.reportingPeriod}`,
      },
    });
    const chunks = [];
    const userById = new Map(users.map((user) => [user._id, user]));
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    document
      .fillColor("#0b1d3a")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text("CONNECTED GROWTH LAB");
    document.moveDown(1.5);
    document.fontSize(24).text(report.name);
    document.moveDown(0.35);
    document
      .fillColor("#53647d")
      .font("Helvetica")
      .fontSize(10)
      .text(
        `${report.type} report  •  ${report.reportingPeriod}  •  Version ${report.version || 1}`,
      );
    document.moveDown(0.4);
    document.text(
      `Audience: ${report.audience || "Named stakeholders"}  •  Status: ${report.status}`,
    );
    if (!["Approved", "Submitted"].includes(report.status)) {
      document.moveDown(1);
      document
        .fillColor("#a64b3c")
        .font("Helvetica-Bold")
        .text("DRAFT — NOT YET APPROVED");
    }

    document.moveDown(1.5);
    for (const section of report.sections || []) {
      if (document.y > 700) document.addPage();
      document
        .fillColor("#0b1d3a")
        .font("Helvetica-Bold")
        .fontSize(15)
        .text(section.name);
      document.moveDown(0.35);
      document
        .fillColor("#17243b")
        .font("Helvetica")
        .fontSize(10.5)
        .text(
          section.narrative ||
            "This section has not yet been drafted. Return to the report workspace to complete it.",
          { lineGap: 3 },
        );
      document.moveDown(0.45);
      document
        .fillColor("#66758b")
        .fontSize(8.5)
        .text(
          `Section owner: ${userById.get(section.ownerId)?.name || section.ownerId || "Unassigned"}  •  Workflow: ${section.status || "Preparing"}`,
        );
      document.moveDown(1.25);
    }

    if (document.y > 620) document.addPage();
    document
      .fillColor("#0b1d3a")
      .font("Helvetica-Bold")
      .fontSize(15)
      .text("Source register");
    document.moveDown(0.5);
    if (!sources.length) {
      document
        .fillColor("#66758b")
        .font("Helvetica")
        .fontSize(9)
        .text("No source records are linked to this report.");
    } else {
      for (const source of sources) {
        document
          .fillColor("#17243b")
          .font("Helvetica-Bold")
          .fontSize(9)
          .text(sourceDisplayName(source), { continued: true })
          .font("Helvetica")
          .fillColor("#66758b")
          .text(
            `  •  ${source.sourceType}  •  ${source.status || "Linked"}  •  ${source._id}`,
          );
        document.moveDown(0.35);
      }
    }

    if (report.approvedBy) {
      document.moveDown(1.25);
      document
        .fillColor("#0b1d3a")
        .font("Helvetica-Bold")
        .fontSize(11)
        .text("Approval record");
      document
        .fillColor("#53647d")
        .font("Helvetica")
        .fontSize(9)
        .text(
          `Approved by ${userById.get(report.approvedBy)?.name || report.approvedBy} on ${new Date(report.approvedAt).toLocaleDateString("en-GB")}.`,
        );
    }

    document.end();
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

  router.use(createAssetRouter(db));
  router.use(createContractRouter(db));
  router.use(createDeliveryRouter(db));
  router.use(createReportIntelligenceRouter(db));
  router.use(createOutreachRouter(db));

  router.get("/health", async (_req, res) => {
    await db.command({ ping: 1 });
    res.json({
      ok: true,
      database: db.databaseName,
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/session/personas", async (_req, res) => {
    if (!demoPersonasEnabled())
      return res
        .status(404)
        .json({ error: "Development personas are disabled" });
    const users = await db
      .collection("users")
      .find({})
      .sort({ name: 1 })
      .toArray();
    res.json({ data: users });
  });

  router.get("/session", async (req, res) => {
    const actor = await actorFrom(req, db);
    res.json({
      data: actor,
      authentication: entraEnabled() ? "entra" : "demo",
    });
  });

  router.post("/auth/logout", async (_req, res) => {
    res.status(204).end();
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
    if (resource === "events" && !String(req.body?.projectId || "").trim())
      return res.status(400).json({
        error: "Select a project for this event",
      });
    const parsed = validateCreate(resource, req.body);
    if (resource === "events") {
      const project = await db.collection("projects").findOne({
        _id: parsed.projectId,
        archived: { $ne: true },
      });
      if (!project)
        return res.status(400).json({
          error: "Select an active project for this event",
        });
    }
    const record = {
      _id: idFor(resource),
      ...cleanForWrite(parsed),
      ...(resource === "events"
        ? {
            endDate: parsed.endDate || parsed.startDate,
            trackingMode: parsed.trackingMode || "AGGREGATE",
            version: 1,
          }
        : {}),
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
    if (resource === "projects") {
      if (req.body?.confirmation !== "DELETE")
        return res
          .status(400)
          .json({ error: "Type DELETE exactly to confirm project deletion" });
      const project = await db.collection("projects").findOne({
        _id: id,
        archived: { $ne: true },
      });
      if (!project) return res.status(404).json({ error: "Project not found" });
      if (!project.createdBy)
        return res.status(409).json({
          error:
            "This project's creator is not recorded, so it cannot be deleted",
        });
      if (project.createdBy !== actor._id)
        return res.status(403).json({
          error: "Only the person who created this project can delete it",
        });
      try {
        const result = await archiveProjectHierarchy(db, project, actor);
        return res.json({ data: result });
      } catch (error) {
        return res.status(error.status || 500).json({ error: error.message });
      }
    }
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
    } else if (resource === "tasks" && action === "move") {
      if (existing.ownerId !== actor._id && actor.role !== "platform_admin")
        return res
          .status(403)
          .json({ error: "Only the task owner can move this task" });
      const nextStatus = String(req.body?.status || "").trim();
      if (!taskBoardStatuses.has(nextStatus))
        return res.status(400).json({
          error: "Select a valid My Work column",
        });
      update = {
        status: nextStatus,
        completedAt: nextStatus === "Completed" ? new Date() : null,
        completedBy: nextStatus === "Completed" ? actor._id : null,
      };
      summary = `Task moved to ${nextStatus}`;
    } else if (resource === "projects" && action === "save-plan-item") {
      const parsed = validatePlanItem(req.body);
      const itemId = parsed.id || `plan-${randomUUID()}`;
      if (parsed.dependencyIds.includes(itemId)) {
        return res
          .status(400)
          .json({ error: "A plan item cannot depend on itself" });
      }
      const planItems = existing.planItems || [];
      const knownIds = new Set(planItems.map((item) => item.id));
      const unknownDependency = parsed.dependencyIds.find(
        (dependencyId) => !knownIds.has(dependencyId),
      );
      if (unknownDependency) {
        return res.status(400).json({
          error: `Dependency ${unknownDependency} is not part of this project plan`,
        });
      }
      const now = new Date();
      const previous = planItems.find((item) => item.id === itemId);
      const nextItem = {
        ...parsed,
        id: itemId,
        createdAt: previous?.createdAt || now,
        createdBy: previous?.createdBy || actor._id,
        updatedAt: now,
        updatedBy: actor._id,
      };
      const nextPlanItems = previous
        ? planItems.map((item) => (item.id === itemId ? nextItem : item))
        : [...planItems, nextItem];
      update = {
        planItems: nextPlanItems,
        ...planDerivedFields(nextPlanItems),
      };
      summary = previous
        ? "Project plan item updated"
        : "Project plan item added";
    } else if (resource === "projects" && action === "baseline-plan") {
      const items = existing.planItems || [];
      if (!items.length) {
        return res
          .status(409)
          .json({ error: "Add project plan items before creating a baseline" });
      }
      const version = Number(existing.planBaseline?.version || 0) + 1;
      update = {
        planBaseline: {
          version,
          createdAt: new Date(),
          createdBy: actor._id,
          itemCount: items.length,
          items: items.map((item) => ({
            id: item.id,
            name: item.name,
            startDate: item.startDate,
            endDate: item.endDate,
            status: item.status,
            progress: item.progress,
            dependencyIds: item.dependencyIds || [],
          })),
        },
      };
      summary = `Project plan baseline v${version} created`;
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
    } else if (resource === "reports" && action === "set-sources") {
      const sources = Array.isArray(req.body.sources)
        ? [
            ...new Set(
              req.body.sources.filter((item) => typeof item === "string"),
            ),
          ]
        : [];
      const nextReport = { ...existing, sources };
      update = {
        sources,
        readiness: calculateReportReadiness(nextReport),
        generationStage: sources.length ? "sources" : "setup",
      };
      summary = `${sources.length} report source${sources.length === 1 ? "" : "s"} saved`;
    } else if (resource === "reports" && action === "generate") {
      const sources = await resolveReportSources(db, existing.sources || []);
      if (!sources.length) {
        return res.status(409).json({
          error: "Link source records before generating the report draft",
        });
      }
      const sections = generateReportSections(existing, sources, actor._id);
      const nextReport = { ...existing, sections };
      update = {
        sections,
        readiness: calculateReportReadiness(nextReport),
        status: "Draft",
        generationStage: "draft",
        generatedAt: new Date(),
        generatedBy: actor._id,
      };
      summary = "Reviewable report draft generated from linked CRM sources";
    } else if (resource === "reports" && action === "save-draft") {
      if (["Approved", "Submitted"].includes(existing.status)) {
        return res.status(409).json({
          error: "Approved reports must be reopened before editing",
        });
      }
      if (!Array.isArray(req.body.sections) || !req.body.sections.length) {
        return res.status(400).json({ error: "Report sections are required" });
      }
      const sections = normaliseDraftSections(
        req.body.sections,
        existing.sections || [],
      );
      const nextReport = { ...existing, sections };
      update = {
        sections,
        readiness: calculateReportReadiness(nextReport),
        status: "In review",
        generationStage: "review",
        draftSavedAt: new Date(),
        draftSavedBy: actor._id,
      };
      summary = "Report draft saved for human review";
    } else if (resource === "reports" && action === "resolve-blocker") {
      const note = String(req.body.note || "").trim();
      if (note.length < 8) {
        return res.status(400).json({
          error: "Add a short resolution note before clearing this blocker",
        });
      }
      const sectionId = String(req.body.sectionId || "");
      let matched = false;
      const sections = (existing.sections || []).map((section, index) => {
        const id =
          section.id ||
          `section-${String(section.name || index + 1)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/(^-|-$)/g, "")}`;
        if (id !== sectionId) return { ...section, id };
        matched = true;
        return {
          ...section,
          id,
          blocker: null,
          resolutionNote: note,
          resolvedAt: new Date(),
          resolvedBy: actor._id,
          readiness: Math.max(section.readiness || 0, 90),
          status: String(section.narrative || "").trim()
            ? "Draft ready"
            : "Ready to draft",
        };
      });
      if (!matched)
        return res.status(404).json({ error: "Report section not found" });
      const nextReport = { ...existing, sections };
      update = {
        sections,
        readiness: calculateReportReadiness(nextReport),
      };
      summary = "Readiness blocker resolved with a named audit note";
    } else if (resource === "reports" && action === "approve") {
      const approvalError = canApproveReport(existing);
      if (approvalError) return res.status(409).json({ error: approvalError });
      update = {
        status: "Approved",
        approvedAt: new Date(),
        approvedBy: actor._id,
        readiness: 100,
        generationStage: "export",
        version: (existing.version ?? 0) + 1,
      };
      summary = "Report approved by named reviewer";
    } else if (resource === "reports" && action === "submit") {
      if (existing.status !== "Approved") {
        return res.status(409).json({
          error: "Approve the report before marking it as submitted",
        });
      }
      update = {
        status: "Submitted",
        submittedAt: new Date(),
        submittedBy: actor._id,
        readiness: 100,
        generationStage: "export",
      };
      summary = "Report marked as submitted and retained in the audit trail";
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

  router.get("/reports/:id/export", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "reports"))
      return res.status(403).json({ error: "Not permitted" });
    const report = await db.collection("reports").findOne({
      _id: req.params.id,
      archived: { $ne: true },
    });
    if (!report) return res.status(404).json({ error: "Record not found" });
    const [users, sources] = await Promise.all([
      db.collection("users").find({}).toArray(),
      resolveReportSources(db, report.sources || []),
    ]);
    const pdf = await buildReportPdf(report, users, sources);
    await recordAudit(
      db,
      actor,
      "reports.export",
      "reports",
      report._id,
      "Report PDF exported",
      { status: report.status, version: report.version },
    );
    res
      .status(200)
      .set({
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${reportFilename(report)}"`,
        "content-length": String(pdf.length),
      })
      .send(pdf);
  });

  return router;
}
