import express from "express";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { canAction } from "./catalog.mjs";
import {
  applyProposalCorrection,
  approveImportStage,
  buildContractProposal,
  getApprovalBlockers,
} from "./contract-intelligence.mjs";
import { materializeApprovedImport } from "./materialize-contract.mjs";
import { actorFrom, recordAudit } from "./request-context.mjs";
import { start } from "workflow/api";
import {
  contractIntelligenceEnabled,
  contractProcessor,
  contractUatEnabled,
  contractUatSynchronousProcessing,
} from "./contract-runtime.mjs";
import {
  buildHumanQuestions,
  runContractAgentPipeline,
} from "./contract-agent-pipeline.mjs";

const createSchema = z.object({
  importId: z.string().regex(/^import-[a-zA-Z0-9-]{8,}$/),
  assetIds: z.array(z.string().trim().min(2).max(160)).min(1).max(20),
  name: z.string().trim().min(2).max(240).optional(),
});
const versionSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(8).max(1000).optional(),
});
const proposalSourceRefSchema = z
  .object({
    sourceUnitId: z.string().trim().min(2).max(160).optional(),
    assetId: z.string().trim().min(2).max(160),
    locatorType: z.enum([
      "document",
      "pdf_page",
      "docx_section",
      "paragraph",
      "table",
      "xlsx_range",
    ]),
    page: z.number().int().positive().nullable().optional(),
    paragraph: z.number().int().positive().nullable().optional(),
    table: z.number().int().positive().nullable().optional(),
    section: z.string().trim().max(500).nullable().optional(),
    range: z.string().trim().max(160).nullable().optional(),
    excerpt: z.string().trim().max(500),
    excerptHash: z.string().trim().min(2).max(160),
  })
  .strict();
const proposalFieldSchema = z
  .object({
    value: z.string().max(5000).nullable(),
    status: z.enum(["EXPLICIT", "INFERRED", "MISSING", "CONFLICT"]),
    compositeConfidence: z.number().min(0).max(1),
    sourceRefs: z.array(proposalSourceRefSchema).max(50),
    reviewNote: z.string().trim().max(1000).nullable(),
    extractedValue: z.string().trim().max(1000).nullable().optional(),
    resolution: z
      .enum([
        "CRM_USER_MATCHED",
        "CRM_USER_NOT_FOUND",
        "ROLE_ONLY",
        "OVERSIGHT_ONLY",
      ])
      .optional(),
    origin: z.enum(["AGENT", "HUMAN"]).optional(),
    humanConfirmedBy: z.string().trim().max(160).optional(),
    humanConfirmedAt: z.coerce.date().optional(),
  })
  .strict();
const projectCorrectionSchema = z
  .object(
    Object.fromEntries(
      [
        "name",
        "type",
        "startDate",
        "endDate",
        "description",
        "leadId",
        "managerId",
        "reportingToId",
      ].map((key) => [key, proposalFieldSchema.optional()]),
    ),
  )
  .strict();
const sourceLinkSchema = z
  .object({
    section: z.enum(["obligation", "output", "finance", "coverage"]),
    index: z.number().int().nonnegative().optional(),
    assetId: z.string().trim().min(2).max(160),
    locatorType: z.enum([
      "pdf_page",
      "docx_section",
      "paragraph",
      "table",
      "xlsx_range",
    ]),
    page: z
      .union([z.literal(""), z.coerce.number().int().positive()])
      .optional()
      .transform((value) => (value === "" ? null : value)),
    sectionLabel: z
      .string()
      .trim()
      .max(500)
      .optional()
      .transform((value) => value || null),
    range: z
      .string()
      .trim()
      .max(160)
      .optional()
      .transform((value) => value || null),
    excerpt: z.string().trim().min(3).max(500),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.section !== "finance" && value.index === undefined)
      context.addIssue({
        code: "custom",
        path: ["index"],
        message: "A proposal row is required",
      });
    if (value.locatorType === "pdf_page" && !value.page)
      context.addIssue({
        code: "custom",
        path: ["page"],
        message: "A PDF page is required",
      });
    if (value.locatorType === "xlsx_range" && !value.range)
      context.addIssue({
        code: "custom",
        path: ["range"],
        message: "A workbook range is required",
      });
  });
const coverageResolutionSchema = z
  .object({
    index: z.number().int().nonnegative(),
    status: z.enum(["EXTRACTED", "EXCLUDED"]),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();
const correctionPatchSchema = z.union([
  z.object({ project: projectCorrectionSchema }).strict(),
  z.object({ sourceLink: sourceLinkSchema }).strict(),
  z.object({ coverageResolution: coverageResolutionSchema }).strict(),
]);
const correctionSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    patch: correctionPatchSchema,
  })
  .strict();

function enabled() {
  return contractIntelligenceEnabled();
}

function errorStatus(error) {
  if (/not permitted|only a|different person/i.test(error.message)) return 403;
  if (
    /changed|not awaiting|before materialisation|review blockers/i.test(
      error.message,
    )
  )
    return 409;
  return 400;
}

async function requireAction(req, res, db, action) {
  const actor = await actorFrom(req, db);
  if (!canAction(actor.role, action)) {
    res.status(403).json({ error: "Not permitted to perform this action" });
    return null;
  }
  return actor;
}

export function createContractRouter(db) {
  const router = express.Router();

  router.use("/contract-imports", (_req, res, next) => {
    if (!enabled())
      return res
        .status(404)
        .json({ error: "Contract intelligence is disabled" });
    next();
  });

  router.post("/contract-imports", async (req, res) => {
    const actor = await requireAction(req, res, db, "contract.upload");
    if (!actor) return;
    const input = createSchema.parse(req.body);
    const assets = await db
      .collection("assets")
      .find({ _id: { $in: input.assetIds } })
      .toArray();
    if (assets.length !== input.assetIds.length)
      return res
        .status(400)
        .json({ error: "One or more uploaded assets do not exist" });
    if (
      assets.some(
        (asset) =>
          asset.purpose !== "CONTRACT_SOURCE" ||
          asset.ownerType !== "contractImport" ||
          asset.ownerId !== input.importId ||
          (actor.role !== "platform_admin" && asset.createdBy !== actor._id),
      )
    )
      return res.status(400).json({
        error: "Every contract source must belong to this import and uploader",
      });
    if (assets.some((asset) => asset.quarantineStatus === "INFECTED"))
      return res
        .status(409)
        .json({ error: "An infected asset cannot be added to an import" });
    if (
      assets.reduce((total, asset) => total + Number(asset.size || 0), 0) >
      200 * 1024 * 1024
    )
      return res
        .status(413)
        .json({ error: "The contract package cannot exceed 200 MB" });
    const now = new Date();
    const initialState = assets.every(
      (asset) => asset.quarantineStatus === "CLEAN",
    )
      ? "UPLOADED"
      : "QUARANTINED";
    const record = {
      _id: input.importId,
      name: input.name || assets[0]?.name || "Contract package",
      assetIds: input.assetIds,
      state: initialState,
      version: 1,
      approvals: {},
      stageHistory: [{ state: initialState, at: now, actorId: actor._id }],
      createdAt: now,
      updatedAt: now,
      createdBy: actor._id,
    };
    try {
      await db.collection("contractImports").insertOne(record);
    } catch (error) {
      if (error?.code === 11000)
        return res
          .status(409)
          .json({ error: "This contract import already exists" });
      throw error;
    }
    await recordAudit(
      db,
      actor,
      "contract.import.created",
      "contractImports",
      record._id,
      "Contract package created",
      {
        assetCount: record.assetIds.length,
        testRun: process.env.ENABLE_AGENT_FIXTURES === "true",
      },
    );
    res.status(201).json({ data: record });
  });

  router.get("/contract-imports", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (
      !["programme_manager", "impact_officer", "platform_admin"].includes(
        actor.role,
      )
    )
      return res
        .status(403)
        .json({ error: "Not permitted to review contract imports" });
    const data = await db
      .collection("contractImports")
      .find({ archived: { $ne: true } })
      .sort({ updatedAt: -1 })
      .limit(100)
      .toArray();
    res.json({ data });
  });

  router.get("/contract-imports/:id", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (
      !["programme_manager", "impact_officer", "platform_admin"].includes(
        actor.role,
      )
    )
      return res
        .status(403)
        .json({ error: "Not permitted to review contract imports" });
    const [record, extraction] = await Promise.all([
      db.collection("contractImports").findOne({ _id: req.params.id }),
      db.collection("extractionProposals").findOne({ importId: req.params.id }),
    ]);
    if (!record)
      return res.status(404).json({ error: "Contract import not found" });
    res.json({
      data: { ...record, proposal: extraction?.proposal || record.proposal },
    });
  });

  router.get("/contract-imports/:id/progress", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (
      !["programme_manager", "impact_officer", "platform_admin"].includes(
        actor.role,
      )
    )
      return res
        .status(403)
        .json({ error: "Not permitted to review contract imports" });
    const record = await db
      .collection("contractImports")
      .findOne({ _id: req.params.id });
    if (!record)
      return res.status(404).json({ error: "Contract import not found" });
    const [run, manifest, extraction] = await Promise.all([
      db
        .collection("contractProcessingRuns")
        .find({ importId: record._id })
        .sort({ startedAt: -1 })
        .limit(1)
        .next(),
      db
        .collection("contractSourceManifests")
        .findOne({ importId: record._id }),
      db.collection("extractionProposals").findOne({ importId: record._id }),
    ]);
    res.json({
      data: run
        ? {
            ...run,
            manifest,
            questions: run.questions || extraction?.questions || [],
          }
        : {
            importId: record._id,
            status:
              record.state === "QUARANTINED" ? "WAITING_FOR_SCAN" : "QUEUED",
            currentStage: null,
            progress: 0,
            stages: [],
            manifest,
            questions: extraction?.questions || record.humanQuestions || [],
          },
    });
  });

  router.patch("/contract-imports/:id/proposal", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (
      !["programme_manager", "impact_officer", "platform_admin"].includes(
        actor.role,
      )
    )
      return res
        .status(403)
        .json({ error: "Not permitted to edit this proposal" });
    const input = correctionSchema.parse(req.body);
    const existing = await db
      .collection("contractImports")
      .findOne({ _id: req.params.id });
    if (!existing)
      return res.status(404).json({ error: "Contract import not found" });
    try {
      let proposalPatch = input.patch;
      let correctionType = "project-field";
      if (input.patch.sourceLink) {
        correctionType = "source-link";
        const link = input.patch.sourceLink;
        if (!(existing.assetIds || []).includes(link.assetId))
          return res
            .status(400)
            .json({ error: "The cited asset is not part of this import" });
        const sourceAsset = await db.collection("assets").findOne({
          _id: link.assetId,
          ownerType: "contractImport",
          ownerId: existing._id,
          quarantineStatus: "CLEAN",
          archived: { $ne: true },
        });
        if (!sourceAsset)
          return res.status(400).json({
            error: "Only a clean active source from this import can be cited",
          });
        const nextProposal = structuredClone(existing.proposal || {});
        let target;
        if (link.section === "obligation")
          target = nextProposal.obligations?.[link.index];
        if (link.section === "output")
          target = nextProposal.outputs?.[link.index];
        if (link.section === "coverage")
          target = nextProposal.coverage?.[link.index];
        if (link.section === "finance") target = nextProposal.finance;
        if (!target)
          return res
            .status(400)
            .json({ error: "The proposal row no longer exists" });
        const sourceRef = {
          assetId: link.assetId,
          locatorType: link.locatorType,
          page: link.page || null,
          section: link.sectionLabel || null,
          range: link.range || null,
          excerpt: link.excerpt,
          excerptHash: createHash("sha256").update(link.excerpt).digest("hex"),
        };
        target.sourceRefs = [
          ...(target.sourceRefs || []).filter(
            (item) =>
              !(
                item.assetId === sourceRef.assetId &&
                item.excerptHash === sourceRef.excerptHash
              ),
          ),
          sourceRef,
        ];
        proposalPatch =
          link.section === "obligation"
            ? { obligations: nextProposal.obligations }
            : link.section === "output"
              ? { outputs: nextProposal.outputs }
              : link.section === "coverage"
                ? { coverage: nextProposal.coverage }
                : { finance: nextProposal.finance };
      }
      if (input.patch.coverageResolution) {
        correctionType = "coverage-resolution";
        const resolution = input.patch.coverageResolution;
        const coverage = structuredClone(existing.proposal?.coverage || []);
        if (!coverage[resolution.index])
          return res
            .status(400)
            .json({ error: "The coverage row no longer exists" });
        coverage[resolution.index] = {
          ...coverage[resolution.index],
          status: resolution.status,
          reason: resolution.reason,
          reviewedAt: new Date(),
          reviewedBy: actor._id,
        };
        proposalPatch = { coverage };
      }
      const updated = applyProposalCorrection(
        existing,
        proposalPatch,
        actor._id,
        input.expectedVersion,
      );
      let questions = existing.humanQuestions || [];
      if (input.patch.project) {
        const correctedPaths = new Set(
          Object.keys(input.patch.project).map((field) => `project.${field}`),
        );
        for (const field of Object.keys(input.patch.project)) {
          if (!updated.proposal.project?.[field]) continue;
          updated.proposal.project[field].origin = "HUMAN";
          updated.proposal.project[field].compositeConfidence = 1;
          updated.proposal.project[field].humanConfirmedBy = actor._id;
          updated.proposal.project[field].humanConfirmedAt = new Date();
        }
        updated.validationIssues = (existing.validationIssues || []).filter(
          (issue) => !correctedPaths.has(issue.path),
        );
        questions = buildHumanQuestions(
          updated.proposal,
          updated.validationIssues,
        );
        updated.humanQuestions = questions;
      }
      await Promise.all([
        db
          .collection("contractImports")
          .replaceOne({ _id: existing._id }, updated),
        db.collection("extractionProposals").updateOne(
          { importId: existing._id },
          {
            $set: {
              proposal: updated.proposal,
              validationIssues:
                updated.validationIssues || existing.validationIssues || [],
              questions,
              version: updated.version,
              updatedAt: new Date(),
              updatedBy: actor._id,
            },
          },
          { upsert: true },
        ),
        db.collection("contractProcessingRuns").updateMany(
          { importId: existing._id },
          {
            $set: {
              questions,
              status: questions.length ? "NEEDS_INPUT" : "COMPLETED",
              updatedAt: new Date(),
            },
          },
        ),
      ]);
      await recordAudit(
        db,
        actor,
        "contract.proposal.corrected",
        "contractImports",
        existing._id,
        "Contract proposal corrected; approvals invalidated",
        { version: updated.version, correctionType },
      );
      res.json({ data: updated });
    } catch (error) {
      res.status(errorStatus(error)).json({ error: error.message });
    }
  });

  router.post("/contract-imports/:id/actions/start", async (req, res) => {
    const actor = await requireAction(req, res, db, "contract.upload");
    if (!actor) return;
    const existing = await db
      .collection("contractImports")
      .findOne({ _id: req.params.id });
    if (!existing)
      return res.status(404).json({ error: "Contract import not found" });
    if (
      !["UPLOADED", "QUARANTINED", "RETRYABLE_FAILED"].includes(existing.state)
    )
      return res.status(409).json({
        error: "This import cannot be started from its current state",
      });
    const assets = await db
      .collection("assets")
      .find({ _id: { $in: existing.assetIds || [] } })
      .toArray();
    if (
      assets.length !== existing.assetIds?.length ||
      assets.some((asset) => asset.quarantineStatus !== "CLEAN")
    )
      return res.status(409).json({
        error: contractUatEnabled()
          ? "All sample contract files must pass structural validation before extraction"
          : "All contract files must pass malware scanning before extraction",
      });
    const explicitFixture = req.body.fixture;
    if (explicitFixture && process.env.ENABLE_AGENT_FIXTURES !== "true")
      return res.status(400).json({ error: "Agent fixtures are not enabled" });
    if (explicitFixture) {
      const proposal = buildContractProposal(explicitFixture);
      const now = new Date();
      const run = {
        _id: `agent-${randomUUID()}`,
        importId: existing._id,
        mode: "DETERMINISTIC_FIXTURE",
        modelId: null,
        promptVersion: "fixture-v1",
        schemaVersion: "contract-proposal-v2",
        status: "COMPLETED",
        startedAt: now,
        completedAt: now,
        createdBy: actor._id,
      };
      const result = await db.collection("contractImports").findOneAndUpdate(
        { _id: existing._id, state: existing.state },
        {
          $set: {
            proposal,
            state: "PM_REVIEW",
            approvals: {},
            updatedAt: now,
            lastError: null,
          },
          $push: {
            stageHistory: {
              state: "PM_REVIEW",
              at: now,
              actorId: actor._id,
            },
          },
        },
        { returnDocument: "after" },
      );
      await Promise.all([
        db.collection("extractionProposals").updateOne(
          { importId: existing._id },
          {
            $set: {
              importId: existing._id,
              proposal,
              version: result.version,
              status: "PM_REVIEW",
              updatedAt: now,
            },
            $setOnInsert: { _id: `proposal-${randomUUID()}`, createdAt: now },
          },
          { upsert: true },
        ),
        db.collection("agentRuns").insertOne(run),
        recordAudit(
          db,
          actor,
          "contract.extraction.completed",
          "contractImports",
          existing._id,
          "Contract fixture extraction completed and is ready for review",
          { agentRunId: run._id, testRun: true },
        ),
      ]);
      return res.json({ data: result });
    }

    const processor = contractProcessor();
    if (processor === "gemini" && !process.env.GEMINI_API_KEY)
      return res
        .status(503)
        .json({ error: "The contract extraction service is not configured" });
    const now = new Date();
    let workflowRunId = null;
    if (
      processor === "gemini" &&
      process.env.ENABLE_DURABLE_WORKFLOW === "true"
    ) {
      const workflowRun = await start(
        {
          workflowId:
            "workflow//./workflows/contract-import//contractImportWorkflow",
        },
        [{ importId: existing._id, schemaVersion: "contract-proposal-v3" }],
      );
      workflowRunId = workflowRun.runId;
    }
    const queued = await db.collection("contractImports").findOneAndUpdate(
      { _id: existing._id, state: existing.state },
      {
        $set: {
          state: "VALIDATING",
          workflowRunId,
          processor,
          updatedAt: now,
        },
        $push: {
          stageHistory: {
            state: "VALIDATING",
            at: now,
            actorId: actor._id,
          },
        },
      },
      { returnDocument: "after" },
    );
    if (!queued)
      return res.status(409).json({ error: "The import state changed" });
    await recordAudit(
      db,
      actor,
      "contract.extraction.started",
      "contractImports",
      existing._id,
      "Contract specialist extraction started",
      { processor, workflowRunId, testRun: processor === "fixture" },
    );
    if (!workflowRunId && contractUatSynchronousProcessing()) {
      try {
        await runContractAgentPipeline(db, existing._id, { processor });
        const completed = await db
          .collection("contractImports")
          .findOne({ _id: existing._id });
        return res.json({ data: completed });
      } catch {
        return res.status(502).json({
          error:
            "Contract extraction did not complete. Open the import to review the failed stage and retry.",
        });
      }
    }
    if (!workflowRunId) {
      void runContractAgentPipeline(db, existing._id, { processor }).catch(
        () => {},
      );
    }
    return res.status(202).json({ data: queued });
  });

  async function approve(req, res, stage, permission) {
    const actor = await requireAction(req, res, db, permission);
    if (!actor) return;
    const input = versionSchema.parse(req.body);
    const existing = await db
      .collection("contractImports")
      .findOne({ _id: req.params.id });
    if (!existing)
      return res.status(404).json({ error: "Contract import not found" });
    try {
      const blockers = getApprovalBlockers(
        existing.proposal,
        stage,
        existing.validationIssues,
      );
      if (blockers.length)
        throw new Error(`Resolve review blockers: ${blockers.join("; ")}`);
      const approved = approveImportStage(existing, {
        stage,
        actor,
        expectedVersion: input.expectedVersion,
        overrideReason: input.reason,
      });
      approved.updatedAt = new Date();
      approved.stageHistory = [
        ...(existing.stageHistory || []),
        { state: approved.state, at: approved.updatedAt, actorId: actor._id },
      ];
      await db
        .collection("contractImports")
        .replaceOne({ _id: existing._id }, approved);
      await recordAudit(
        db,
        actor,
        approved.approvals?.[stage]?.override
          ? `contract.approve.${stage}.override`
          : `contract.approve.${stage}`,
        "contractImports",
        existing._id,
        `${stage === "operational" ? "Operational" : "Impact"} contract extraction approved`,
        {
          version: approved.version,
          reason: input.reason || null,
          testRun: process.env.ENABLE_AGENT_FIXTURES === "true",
        },
      );
      if (stage === "impact") {
        const ids = await materializeApprovedImport(db, approved, actor);
        const active = await db
          .collection("contractImports")
          .findOne({ _id: existing._id });
        return res.json({ data: { ...active, ...ids } });
      }
      res.json({ data: approved });
    } catch (error) {
      res.status(errorStatus(error)).json({ error: error.message });
    }
  }

  router.post("/contract-imports/:id/actions/approve-operational", (req, res) =>
    approve(req, res, "operational", "contract.reviewOperational"),
  );
  router.post("/contract-imports/:id/actions/approve-impact", (req, res) =>
    approve(req, res, "impact", "contract.reviewImpact"),
  );

  router.post("/contract-imports/:id/actions/retry", async (req, res) => {
    const actor = await requireAction(req, res, db, "contract.retry");
    if (!actor) return;
    const input = z
      .object({ reason: z.string().trim().min(8).max(1000) })
      .parse(req.body);
    const existing = await db
      .collection("contractImports")
      .findOne({ _id: req.params.id });
    if (!existing)
      return res.status(404).json({ error: "Contract import not found" });
    if (!["RETRYABLE_FAILED", "TERMINAL_FAILED"].includes(existing.state))
      return res
        .status(409)
        .json({ error: "This import is not awaiting a retry" });
    if (existing.state === "TERMINAL_FAILED" && actor.role !== "platform_admin")
      return res.status(403).json({
        error: "Only a platform administrator can resolve a dead letter",
      });
    const now = new Date();
    const result = await db.collection("contractImports").findOneAndUpdate(
      { _id: existing._id, state: existing.state },
      {
        $set: {
          state: "UPLOADED",
          lastError: null,
          retryReason: input.reason,
          retriedAt: now,
          retriedBy: actor._id,
          updatedAt: now,
        },
        $push: {
          stageHistory: { state: "UPLOADED", at: now, actorId: actor._id },
        },
      },
      { returnDocument: "after" },
    );
    if (existing.state === "TERMINAL_FAILED") {
      await db.collection("deadLetterJobs").updateMany(
        { importId: existing._id, status: "OPEN" },
        {
          $set: {
            status: "RESOLVED_FOR_RETRY",
            resolvedAt: now,
            resolvedBy: actor._id,
            resolutionReason: input.reason,
          },
        },
      );
    }
    await recordAudit(
      db,
      actor,
      existing.state === "TERMINAL_FAILED"
        ? "contract.dead-letter.resolved"
        : "contract.retry.requested",
      "contractImports",
      existing._id,
      "Contract extraction reset for a controlled retry",
      { reason: input.reason },
    );
    res.json({ data: result });
  });

  router.post("/contract-imports/:id/actions/cancel", async (req, res) => {
    const actor = await requireAction(req, res, db, "contract.upload");
    if (!actor) return;
    const result = await db.collection("contractImports").findOneAndUpdate(
      { _id: req.params.id, state: { $nin: ["ACTIVE", "CANCELLED"] } },
      {
        $set: {
          state: "CANCELLED",
          cancelledAt: new Date(),
          cancelledBy: actor._id,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );
    if (!result)
      return res.status(409).json({ error: "This import cannot be cancelled" });
    res.json({ data: result });
  });

  return router;
}
