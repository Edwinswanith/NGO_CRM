import { createHash, randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { put } from "@vercel/blob";
import sharp from "sharp";
import { can, canAction } from "./catalog.mjs";
import { buildReportSnapshot } from "./report-snapshots.mjs";
import { buildReportDocx, buildReportPdf } from "./report-export.mjs";
import { actorFrom, recordAudit } from "./request-context.mjs";
import { generateReportNarratives } from "./report-narrative-agent.mjs";
import { downloadAssetBuffer } from "./document-parsers.mjs";

const id = z.string().trim().min(2).max(160);
const dateish = z
  .union([z.string(), z.date()])
  .transform((value) => new Date(value))
  .refine((value) => !Number.isNaN(value.getTime()), "Enter a valid date");
const createSchema = z.object({
  evidenceBacked: z.literal(true),
  projectId: id,
  name: z.string().trim().min(2).max(300),
  type: z.string().trim().min(2).max(120),
  reportingPeriod: z.string().trim().min(2).max(120),
  audience: z.string().trim().min(2).max(300),
  asOf: dateish,
  selectedAssetIds: z.array(id).max(6).default([]),
});
const reportSourcesSchema = z.object({
  selectedAssetIds: z.array(id).max(6),
  expectedVersion: z.number().int().positive(),
});

function featureOn() {
  return process.env.ENABLE_CONTRACT_AGENT === "true";
}

async function loadFacts(db, report) {
  const project = await db
    .collection("projects")
    .findOne({ _id: report.projectId, archived: { $ne: true } });
  if (!project) return null;
  const [
    obligations,
    planItems,
    events,
    attendance,
    outputs,
    evidence,
    finance,
  ] = await Promise.all([
    db
      .collection("contractObligations")
      .find({ projectId: project._id, archived: { $ne: true } })
      .toArray(),
    db
      .collection("projectPlanItems")
      .find({ projectId: project._id, archived: { $ne: true } })
      .toArray(),
    db
      .collection("events")
      .find({ projectId: project._id, archived: { $ne: true } })
      .toArray(),
    db
      .collection("eventAttendanceSummaries")
      .find({ projectId: project._id })
      .toArray(),
    db
      .collection("outputs")
      .find({ projectId: project._id, archived: { $ne: true } })
      .toArray(),
    db
      .collection("evidence")
      .find({ projectId: project._id, archived: { $ne: true } })
      .toArray(),
    db
      .collection("financialSummaries")
      .find({ projectId: project._id, archived: { $ne: true } })
      .toArray(),
  ]);
  const assets = events.length
    ? await db
        .collection("assets")
        .find({
          ownerType: "event",
          ownerId: { $in: events.map((event) => event._id) },
          archived: { $ne: true },
        })
        .toArray()
    : [];
  const baseline = await db
    .collection("projectPlanBaselines")
    .find({ projectId: project._id })
    .sort({ version: -1 })
    .limit(1)
    .next();
  return {
    project,
    obligations,
    planItems,
    events,
    attendance,
    outputs,
    evidence,
    finance,
    assets,
    baseline,
    report,
    asOf: report.asOf,
  };
}

function readinessBlockers(input) {
  const asOf = new Date(input.asOf);
  const blockers = [];
  for (const event of input.events) {
    if (event.status === "DELIVERED")
      blockers.push({ code: "EVENT_COMPLETION_PENDING", recordId: event._id });
    if (event.status === "EVIDENCE_PENDING")
      blockers.push({ code: "EVENT_EVIDENCE_PENDING", recordId: event._id });
    if (
      ["DELIVERED", "EVIDENCE_PENDING"].includes(event.status) &&
      !input.assets.some(
        (asset) =>
          asset.ownerId === event._id && asset.evidenceStatus === "VERIFIED",
      )
    )
      blockers.push({ code: "EVENT_EVIDENCE_MISSING", recordId: event._id });
  }
  for (const item of input.planItems) {
    if (
      item.reportable !== false &&
      item.endDate &&
      new Date(item.endDate) <= asOf &&
      item.status !== "Complete"
    )
      blockers.push({ code: "OVERDUE_MILESTONE", recordId: item._id });
  }
  for (const obligation of input.obligations) {
    const due = obligation.endDate || obligation.dueDate;
    if (
      due &&
      new Date(due) <= asOf &&
      !["Complete", "Verified"].includes(obligation.status)
    )
      blockers.push({ code: "OVERDUE_OBLIGATION", recordId: obligation._id });
  }
  for (const finance of input.finance) {
    if (finance.status !== "Approved")
      blockers.push({ code: "FINANCE_NOT_APPROVED", recordId: finance._id });
  }
  for (const evidence of input.evidence) {
    if (evidence.expiresAt && new Date(evidence.expiresAt) <= asOf)
      blockers.push({ code: "EVIDENCE_EXPIRED", recordId: evidence._id });
  }
  for (const output of input.outputs) {
    if (
      output.status === "Verified" &&
      (!Array.isArray(output.evidenceIds) || output.evidenceIds.length === 0)
    )
      blockers.push({
        code: "OUTPUT_EVIDENCE_RECONCILIATION",
        recordId: output._id,
      });
  }
  for (const assetId of input.report.selectedAssetIds || []) {
    const asset = input.assets.find((item) => item._id === assetId);
    if (
      !asset ||
      asset.evidenceStatus !== "VERIFIED" ||
      (asset.purpose === "EVENT_PHOTO" && !asset.publicationConsent)
    )
      blockers.push({
        code: "REPORT_ASSET_NOT_PUBLISHABLE",
        recordId: assetId,
      });
  }
  return blockers;
}

function claimsFromSnapshot(snapshot, report, actor, narratives) {
  return snapshot.facts.map((fact) => ({
    _id: `claim-${createHash("sha256")
      .update(`${report._id}:${snapshot._id}:${fact.key}`)
      .digest("hex")
      .slice(0, 32)}`,
    reportId: report._id,
    snapshotId: snapshot._id,
    factKey: fact.key,
    text:
      narratives?.get(fact.key) ||
      `${fact.label} was ${fact.value}${fact.unit === "percent" ? "%" : ` ${fact.unit}`} as at ${new Date(snapshot.asOf).toLocaleDateString("en-GB")}.`,
    value: fact.value,
    unit: fact.unit,
    sourceRecordIds: fact.sourceRecordIds,
    sourceVersions: snapshot.sourceVersions.filter((item) =>
      fact.sourceRecordIds.includes(item.recordId),
    ),
    verificationStatus: "PENDING",
    publicationStatus: "DRAFT",
    createdAt: new Date(),
    createdBy: actor._id,
  }));
}

export function createReportIntelligenceRouter(db) {
  const router = express.Router();
  router.use((req, _res, next) => {
    if (!featureOn()) return next("router");
    next();
  });

  router.post("/reports", async (req, res, next) => {
    if (req.body?.evidenceBacked !== true) return next("router");
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "report.generate"))
      return res
        .status(403)
        .json({ error: "Not permitted to generate reports" });
    const input = createSchema.parse(req.body);
    const project = await db
      .collection("projects")
      .findOne({ _id: input.projectId, archived: { $ne: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const now = new Date();
    const report = {
      _id: `report-${randomUUID()}`,
      ...input,
      ownerId: actor._id,
      status: "SETUP",
      workflowStage: "SETUP",
      readiness: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor._id,
    };
    await db.collection("reports").insertOne(report);
    res.status(201).json({ data: report });
  });

  router.get("/projects/:id/report-assets", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "reports"))
      return res.status(403).json({ error: "Not permitted" });
    const events = await db
      .collection("events")
      .find(
        { projectId: req.params.id, archived: { $ne: true } },
        { projection: { _id: 1, name: 1, startDate: 1 } },
      )
      .toArray();
    if (!events.length) return res.json({ data: [] });
    const eventById = new Map(events.map((event) => [event._id, event]));
    const assets = await db
      .collection("assets")
      .find(
        {
          ownerType: "event",
          ownerId: { $in: events.map((event) => event._id) },
          purpose: "EVENT_PHOTO",
          quarantineStatus: "CLEAN",
          evidenceStatus: "VERIFIED",
          publicationConsent: true,
          archived: { $ne: true },
        },
        {
          projection: {
            _id: 1,
            name: 1,
            mimeType: 1,
            ownerId: 1,
            version: 1,
          },
        },
      )
      .sort({ createdAt: -1 })
      .toArray();
    res.json({
      data: assets.map((asset) => ({
        ...asset,
        eventName: eventById.get(asset.ownerId)?.name || "Event",
        eventDate: eventById.get(asset.ownerId)?.startDate || null,
      })),
    });
  });

  router.patch("/reports/:id/sources", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "report.generate"))
      return res.status(403).json({ error: "Not permitted" });
    const input = reportSourcesSchema.parse(req.body);
    const report = await db.collection("reports").findOne({
      _id: req.params.id,
      status: "SETUP",
      workflowStage: "SETUP",
      archived: { $ne: true },
    });
    if (!report)
      return res.status(409).json({
        error: "Report sources are locked after the fact snapshot is created",
      });
    if (Number(report.version) !== input.expectedVersion)
      return res
        .status(409)
        .json({ error: "Report changed; reload and retry" });
    const events = await db
      .collection("events")
      .find(
        { projectId: report.projectId, archived: { $ne: true } },
        { projection: { _id: 1 } },
      )
      .toArray();
    if (input.selectedAssetIds.length) {
      const eligible = await db.collection("assets").countDocuments({
        _id: { $in: input.selectedAssetIds },
        ownerType: "event",
        ownerId: { $in: events.map((event) => event._id) },
        purpose: "EVENT_PHOTO",
        quarantineStatus: "CLEAN",
        evidenceStatus: "VERIFIED",
        publicationConsent: true,
        archived: { $ne: true },
      });
      if (eligible !== new Set(input.selectedAssetIds).size)
        return res.status(400).json({
          error:
            "Select only verified project photographs with publication consent",
        });
    }
    const result = await db.collection("reports").findOneAndUpdate(
      { _id: report._id, version: report.version },
      {
        $set: {
          selectedAssetIds: [...new Set(input.selectedAssetIds)],
          updatedAt: new Date(),
          updatedBy: actor._id,
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!result)
      return res
        .status(409)
        .json({ error: "Report changed; reload and retry" });
    await recordAudit(
      db,
      actor,
      "report.sources.updated",
      "reports",
      report._id,
      "Optional report photographs updated",
      { selectedAssetIds: result.selectedAssetIds },
    );
    res.json({ data: result });
  });

  router.post("/reports/:id/actions/snapshot", async (req, res, next) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "report.generate"))
      return res.status(403).json({ error: "Not permitted" });
    const report = await db
      .collection("reports")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (report && !report.workflowStage) return next("router");
    if (!report) return res.status(404).json({ error: "Report not found" });
    if (!["SETUP", "SOURCES"].includes(report.status))
      return res.status(409).json({
        error: "Create a new report version to take another snapshot",
      });
    const input = await loadFacts(db, report);
    if (!input) return res.status(404).json({ error: "Project not found" });
    const snapshot = buildReportSnapshot(input);
    snapshot.blockers = readinessBlockers(input);
    snapshot.selectedAssets = input.assets
      .filter((asset) => (report.selectedAssetIds || []).includes(asset._id))
      .map((asset) => ({
        assetId: asset._id,
        name: asset.name,
        ownerId: asset.ownerId,
        mimeType: asset.mimeType,
        checksum: asset.checksum,
        version: Number(asset.version || 1),
      }));
    snapshot.sourceVersions = snapshot.sourceVersions.map((item) => {
      const records = [
        input.project,
        ...input.obligations,
        ...input.planItems,
        ...input.events,
        ...input.attendance,
        ...input.outputs,
        ...input.evidence,
        ...input.finance,
        ...input.assets,
        ...(input.baseline ? [input.baseline] : []),
      ];
      return {
        ...item,
        version:
          records.find((record) => record._id === item.recordId)?.version || 1,
      };
    });
    snapshot.sourceVersions.push(
      ...snapshot.selectedAssets.map((asset) => ({
        recordId: asset.assetId,
        version: asset.version,
      })),
    );
    await db
      .collection("reportSnapshots")
      .updateOne(
        { _id: snapshot._id },
        { $setOnInsert: snapshot },
        { upsert: true },
      );
    const result = await db.collection("reports").findOneAndUpdate(
      { _id: report._id, version: report.version },
      {
        $set: {
          snapshotId: snapshot._id,
          status: "SOURCES",
          workflowStage: "SOURCES",
          readinessBlockers: snapshot.blockers,
          updatedAt: new Date(),
          snapshotBy: actor._id,
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!result)
      return res
        .status(409)
        .json({ error: "Report changed; reload and retry" });
    res.json({ data: result });
  });

  router.post("/reports/:id/actions/generate", async (req, res, next) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "report.generate"))
      return res.status(403).json({ error: "Not permitted" });
    const report = await db
      .collection("reports")
      .findOne({ _id: req.params.id, status: "SOURCES" });
    if (!report) {
      const legacy = await db
        .collection("reports")
        .findOne({ _id: req.params.id });
      if (legacy && !legacy.workflowStage) return next("router");
      return res.status(409).json({
        error: "Create an immutable source snapshot before generating",
      });
    }
    const snapshot = await db
      .collection("reportSnapshots")
      .findOne({ _id: report.snapshotId });
    if (!snapshot)
      return res.status(409).json({ error: "Report snapshot not found" });
    const narrative = await generateReportNarratives(db, report, snapshot);
    const claims = claimsFromSnapshot(
      snapshot,
      report,
      actor,
      narrative?.byKey,
    );
    if (claims.length)
      await db.collection("reportClaims").bulkWrite(
        claims.map((claim) => ({
          replaceOne: {
            filter: { _id: claim._id },
            replacement: claim,
            upsert: true,
          },
        })),
      );
    await db.collection("reportClaims").deleteMany({
      reportId: report._id,
      snapshotId: report.snapshotId,
      _id: { $nin: claims.map((claim) => claim._id) },
      publicationStatus: "DRAFT",
    });
    const result = await db.collection("reports").findOneAndUpdate(
      { _id: report._id, version: report.version },
      {
        $set: {
          status: "DRAFT",
          workflowStage: "DRAFT",
          generatedAt: new Date(),
          generatedBy: actor._id,
          narrativeAgentRunId: narrative?.run?._id || null,
          updatedAt: new Date(),
          readiness: snapshot.blockers.length ? 65 : 80,
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!result)
      return res
        .status(409)
        .json({ error: "Report changed; reload and retry" });
    res.json({ data: result });
  });

  router.post("/reports/:id/actions/verify-facts", async (req, res, next) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "report.verify"))
      return res
        .status(403)
        .json({ error: "Not permitted to verify report facts" });
    const report = await db
      .collection("reports")
      .findOne({ _id: req.params.id, status: "DRAFT" });
    if (!report) {
      const legacy = await db
        .collection("reports")
        .findOne({ _id: req.params.id });
      if (legacy && !legacy.workflowStage) return next("router");
      return res
        .status(409)
        .json({ error: "The report is not awaiting fact review" });
    }
    if (report.generatedBy === actor._id)
      return res
        .status(403)
        .json({ error: "The report generator cannot verify their own facts" });
    const snapshot = await db
      .collection("reportSnapshots")
      .findOne({ _id: report.snapshotId });
    if (snapshot.blockers?.length)
      return res.status(409).json({
        error: "Resolve report readiness blockers before fact verification",
        blockers: snapshot.blockers,
      });
    await db.collection("reportClaims").updateMany(
      { reportId: report._id },
      {
        $set: {
          verificationStatus: "VERIFIED",
          verifiedAt: new Date(),
          verifiedBy: actor._id,
        },
      },
    );
    const result = await db.collection("reports").findOneAndUpdate(
      { _id: report._id },
      {
        $set: {
          status: "FACT_REVIEW",
          workflowStage: "FACT_REVIEW",
          factVerifiedAt: new Date(),
          factVerifiedBy: actor._id,
          updatedAt: new Date(),
          readiness: 95,
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    res.json({ data: result });
  });

  router.post("/reports/:id/actions/approve", async (req, res, next) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "report.approve"))
      return res
        .status(403)
        .json({ error: "Not permitted to approve reports" });
    const report = await db
      .collection("reports")
      .findOne({ _id: req.params.id, status: "FACT_REVIEW" });
    if (!report) {
      const legacy = await db
        .collection("reports")
        .findOne({ _id: req.params.id });
      if (legacy && !legacy.workflowStage) return next("router");
      return res
        .status(409)
        .json({ error: "The report must pass fact review before approval" });
    }
    if ([report.generatedBy, report.factVerifiedBy].includes(actor._id))
      return res.status(403).json({
        error:
          "The final approver must be distinct from the generator and fact verifier",
      });
    const unverified = await db.collection("reportClaims").countDocuments({
      reportId: report._id,
      verificationStatus: { $ne: "VERIFIED" },
    });
    if (unverified)
      return res
        .status(409)
        .json({ error: "All factual claims must be verified" });
    await db.collection("reportClaims").updateMany(
      { reportId: report._id },
      {
        $set: {
          publicationStatus: "APPROVED",
          approvedAt: new Date(),
          approvedBy: actor._id,
        },
      },
    );
    const result = await db.collection("reports").findOneAndUpdate(
      { _id: report._id },
      {
        $set: {
          status: "APPROVED",
          workflowStage: "EXPORT",
          approvedAt: new Date(),
          approvedBy: actor._id,
          updatedAt: new Date(),
          readiness: 100,
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    await recordAudit(
      db,
      actor,
      "report.approved",
      "reports",
      report._id,
      "Evidence-backed report approved",
      { snapshotId: report.snapshotId, factVerifier: report.factVerifiedBy },
    );
    res.json({ data: result });
  });

  router.get("/reports/:id/claims", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "reports"))
      return res.status(403).json({ error: "Not permitted" });
    const data = await db
      .collection("reportClaims")
      .find({ reportId: req.params.id })
      .sort({ createdAt: 1 })
      .toArray();
    res.json({ data });
  });

  router.post("/reports/:id/actions/new-version", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "report.generate"))
      return res.status(403).json({ error: "Not permitted" });
    const previous = await db.collection("reports").findOne({
      _id: req.params.id,
      status: "APPROVED",
      workflowStage: "EXPORT",
    });
    if (!previous)
      return res
        .status(409)
        .json({ error: "Only an approved report can start a new version" });
    const asOf = z.object({ asOf: dateish }).parse(req.body).asOf;
    const now = new Date();
    const next = {
      _id: `report-${randomUUID()}`,
      evidenceBacked: true,
      projectId: previous.projectId,
      name: previous.name,
      type: previous.type,
      reportingPeriod: previous.reportingPeriod,
      audience: previous.audience,
      asOf,
      ownerId: actor._id,
      status: "SETUP",
      workflowStage: "SETUP",
      readiness: 0,
      version: Number(previous.version || 1) + 1,
      previousReportId: previous._id,
      createdAt: now,
      updatedAt: now,
      createdBy: actor._id,
      selectedAssetIds: [],
    };
    await db.collection("reports").insertOne(next);
    res.status(201).json({ data: next });
  });

  router.post("/reports/:id/exports", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!can(actor.role, "read", "reports"))
      return res.status(403).json({ error: "Not permitted" });
    const format = z
      .object({ format: z.enum(["PDF", "DOCX"]) })
      .parse(req.body).format;
    if (!process.env.BLOB_READ_WRITE_TOKEN)
      return res
        .status(503)
        .json({ error: "Private export storage is not configured" });
    const report = await db
      .collection("reports")
      .findOne({ _id: req.params.id, status: "APPROVED" });
    if (!report)
      return res
        .status(409)
        .json({ error: "Only approved reports can be exported" });
    const [snapshot, claims] = await Promise.all([
      db.collection("reportSnapshots").findOne({ _id: report.snapshotId }),
      db
        .collection("reportClaims")
        .find({ reportId: report._id, publicationStatus: "APPROVED" })
        .toArray(),
    ]);
    if (!snapshot)
      return res.status(409).json({ error: "Report snapshot not found" });
    const selectedAssets = snapshot.selectedAssets?.length
      ? await db
          .collection("assets")
          .find({
            _id: {
              $in: snapshot.selectedAssets.map((asset) => asset.assetId),
            },
            archived: { $ne: true },
          })
          .toArray()
      : [];
    const selectedById = new Map(
      selectedAssets.map((asset) => [asset._id, asset]),
    );
    const reportPhotos = [];
    for (const frozen of snapshot.selectedAssets || []) {
      const asset = selectedById.get(frozen.assetId);
      if (!asset || asset.checksum !== frozen.checksum)
        return res.status(409).json({
          error: `Frozen report photograph ${frozen.assetId} is unavailable or changed`,
        });
      const original = await downloadAssetBuffer(asset);
      const actualChecksum = createHash("sha256")
        .update(original)
        .digest("hex");
      if (actualChecksum !== frozen.checksum)
        return res.status(409).json({
          error: `Frozen report photograph ${frozen.assetId} failed its integrity check`,
        });
      const reportImage = await sharp(original)
        .rotate()
        .resize({
          width: 2400,
          height: 2400,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 84, mozjpeg: true })
        .toBuffer();
      reportPhotos.push({
        asset: { ...frozen, mimeType: "image/jpeg" },
        buffer: reportImage,
      });
    }
    const buffer =
      format === "PDF"
        ? await buildReportPdf(report, snapshot, claims, reportPhotos)
        : await buildReportDocx(report, snapshot, claims, reportPhotos);
    const extension = format.toLowerCase();
    const assetId = `asset-${randomUUID()}`;
    const pathname = `contracts/${report.projectId}/reports/${report._id}/${assetId}.${extension}`;
    const mimeType =
      format === "PDF"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await put(pathname, buffer, {
      access: "private",
      token: process.env.BLOB_READ_WRITE_TOKEN,
      contentType: mimeType,
      addRandomSuffix: false,
    });
    const asset = {
      _id: assetId,
      pathname,
      name: `${report.name}-v${report.version}.${extension}`,
      mimeType,
      size: buffer.length,
      purpose: "REPORT_EXPORT",
      confidentiality: "RESTRICTED",
      ownerType: "report",
      ownerId: report._id,
      quarantineStatus: "CLEAN",
      evidenceStatus: "GENERATED",
      createdAt: new Date(),
      createdBy: actor._id,
      version: 1,
    };
    await db.collection("assets").insertOne(asset);
    res.status(201).json({ data: asset });
  });

  return router;
}
