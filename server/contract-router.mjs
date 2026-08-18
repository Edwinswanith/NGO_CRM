import express from "express";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { canAction } from "./catalog.mjs";
import {
  acceptAllPlanItems,
  applyProposalCorrection,
  approveImportAsOwner,
  approveImportStage,
  buildContractProposal,
  confirmDatedPlanItems,
  detachExcludedPlanDependencies,
  getApprovalBlockers,
  relevantValidationIssues,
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
  mergePlanningUpgrade,
  normalizeProjectBoundaryMilestones,
  repairProposalSourceRefs,
  runContractAgentPipeline,
  validateProposalConsistency,
  verifySourceBackedProposal,
} from "./contract-agent-pipeline.mjs";
import { routeSourceUnits } from "./contract-source-manifest.mjs";
import {
  applyValidationResolution,
  suggestValidationSources,
} from "./contract-validation-resolution.mjs";
import { buildCanonicalContractProjectSpec } from "./contract-project-spec.mjs";

const sourceValidationIssueCodes = new Set([
  "MISSING_SOURCE_REFERENCE",
  "UNKNOWN_SOURCE_UNIT",
  "SOURCE_EXCERPT_MISMATCH",
  "SOURCE_EXCERPT_HASH_MISMATCH",
  "SOURCE_VALUE_CONFLICT",
]);

const createSchema = z.object({
  importId: z.string().regex(/^import-[a-zA-Z0-9-]{8,}$/),
  assetIds: z.array(z.string().trim().min(2).max(160)).min(1).max(20),
  name: z.string().trim().min(2).max(240).optional(),
});
const versionSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(8).max(1000).optional(),
});
const sourceSuggestionQuerySchema = z.object({
  path: z.string().trim().min(3).max(200),
});
const validationResolutionSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    path: z.string().trim().min(3).max(200),
    decision: z.enum([
      "USE_SOURCE",
      "HUMAN_PROVIDED",
      "ACCEPT_DISCREPANCY",
      "EXCLUDE",
      "ACKNOWLEDGE",
    ]),
    code: z.string().trim().min(2).max(160).optional(),
    sourceUnitId: z.string().trim().min(2).max(160).optional(),
    value: z.string().max(5000).nullable().optional(),
    reason: z.string().trim().min(8).max(1000),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.decision === "USE_SOURCE" && !value.sourceUnitId)
      context.addIssue({
        code: "custom",
        path: ["sourceUnitId"],
        message: "Select a stored source unit",
      });
    if (value.decision === "EXCLUDE" && value.path.startsWith("project."))
      context.addIssue({
        code: "custom",
        path: ["decision"],
        message: "Core project fields cannot be excluded",
      });
    if (value.decision === "ACKNOWLEDGE" && !value.code)
      context.addIssue({
        code: "custom",
        path: ["code"],
        message: "The warning code is required",
      });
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
      .nullable()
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
const optionalPlanDateSchema = z.preprocess(
  (value) => (value === "" || value == null ? null : value),
  z.coerce.date().nullable(),
);
const planItemResolutionSchema = z
  .object({
    index: z.number().int().nonnegative(),
    decision: z.enum(["CONFIRMED", "EXCLUDED"]),
    name: z.string().trim().min(2).max(300),
    workstream: z.string().trim().min(1).max(160),
    ownerId: z.string().trim().min(2).max(160),
    startDate: optionalPlanDateSchema,
    endDate: optionalPlanDateSchema,
    dependencyIds: z.array(z.string().trim().min(2).max(160)).max(50),
    reviewNote: z.string().trim().min(3).max(1000),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.decision === "CONFIRMED" && !value.startDate)
      context.addIssue({
        code: "custom",
        path: ["startDate"],
        message: "A confirmed plan requires a start date",
      });
    if (value.decision === "CONFIRMED" && !value.endDate)
      context.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "A confirmed plan requires an end date",
      });
    if (value.startDate && value.endDate && value.endDate < value.startDate)
      context.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "End date cannot be before start date",
      });
  });
const correctionPatchSchema = z.union([
  z.object({ project: projectCorrectionSchema }).strict(),
  z.object({ sourceLink: sourceLinkSchema }).strict(),
  z.object({ coverageResolution: coverageResolutionSchema }).strict(),
  z.object({ planItemResolution: planItemResolutionSchema }).strict(),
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
  if (
    /not permitted|only a|different person|contract owner/i.test(error.message)
  )
    return 403;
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

const contractImportLinkedCollections = [
  "agentRuns",
  "contractProcessingRuns",
  "contractProjectSpecs",
  "contractSourceManifests",
  "contractSourceUnits",
  "deadLetterJobs",
  "extractionProposals",
];

async function archiveContractImport(db, importRecord, actor) {
  const session = db.client.startSession();
  const archivedAt = new Date();
  const archivedCounts = {};
  let archivedImport;
  let sourceAssetsRetained = false;
  try {
    await session.withTransaction(async () => {
      const activeContract = await db
        .collection("contracts")
        .findOne({ importId: importRecord._id, status: "ACTIVE" }, { session });
      sourceAssetsRetained = Boolean(activeContract);
      const archiveFields = {
        archived: true,
        archivedAt,
        archivedBy: actor._id,
        updatedAt: archivedAt,
        updatedBy: actor._id,
      };
      archivedImport = await db.collection("contractImports").findOneAndUpdate(
        {
          _id: importRecord._id,
          createdBy: actor._id,
          archived: { $ne: true },
        },
        {
          $set: {
            ...archiveFields,
            deletedAt: archivedAt,
            deletedBy: actor._id,
          },
        },
        { returnDocument: "after", session },
      );
      if (!archivedImport) {
        const error = new Error(
          "The contract package changed before it could be deleted; reload and try again",
        );
        error.status = 409;
        throw error;
      }
      for (const collectionName of contractImportLinkedCollections) {
        const result = await db
          .collection(collectionName)
          .updateMany(
            { importId: importRecord._id, archived: { $ne: true } },
            { $set: archiveFields },
            { session },
          );
        archivedCounts[collectionName] = result.modifiedCount;
      }
      if (!sourceAssetsRetained) {
        const result = await db.collection("assets").updateMany(
          {
            _id: { $in: importRecord.assetIds || [] },
            archived: { $ne: true },
          },
          { $set: archiveFields },
          { session },
        );
        archivedCounts.assets = result.modifiedCount;
      }
      await recordAudit(
        db,
        actor,
        "contract.import.deleted",
        "contractImports",
        importRecord._id,
        "Contract package deleted by its creator",
        {
          confirmationVerified: true,
          sourceAssetsRetained,
          archivedCounts,
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  return { archivedImport, sourceAssetsRetained, archivedCounts };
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
      ownerId: actor._id,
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

  router.delete("/contract-imports/:id", async (req, res) => {
    if (req.body?.confirmation !== "DELETE")
      return res.status(400).json({
        error: "Type DELETE exactly to confirm contract package deletion",
      });
    const actor = await actorFrom(req, db);
    const importRecord = await db.collection("contractImports").findOne({
      _id: req.params.id,
      archived: { $ne: true },
    });
    if (!importRecord)
      return res.status(404).json({ error: "Contract import not found" });
    if (!importRecord.createdBy)
      return res.status(409).json({
        error:
          "This contract package's creator is not recorded, so it cannot be deleted",
      });
    if (importRecord.createdBy !== actor._id)
      return res.status(403).json({
        error:
          "Only the person who created this contract package can delete it",
      });
    try {
      const result = await archiveContractImport(db, importRecord, actor);
      return res.json({
        data: result.archivedImport,
        meta: {
          sourceAssetsRetained: result.sourceAssetsRetained,
          archivedCounts: result.archivedCounts,
        },
      });
    } catch (error) {
      return res.status(error.status || 500).json({ error: error.message });
    }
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
      db.collection("contractImports").findOne({
        _id: req.params.id,
        archived: { $ne: true },
      }),
      db.collection("extractionProposals").findOne({ importId: req.params.id }),
    ]);
    if (!record)
      return res.status(404).json({ error: "Contract import not found" });
    const proposal = extraction?.proposal || record.proposal;
    res.json({
      data: {
        ...record,
        proposal,
        validationIssues: relevantValidationIssues(
          proposal,
          record.validationIssues,
        ),
      },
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
      .findOne({ _id: req.params.id, archived: { $ne: true } });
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
      .findOne({ _id: req.params.id, archived: { $ne: true } });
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
      if (input.patch.planItemResolution) {
        correctionType = "plan-item-resolution";
        const resolution = input.patch.planItemResolution;
        const planItems = structuredClone(existing.proposal?.planItems || []);
        const current = planItems[resolution.index];
        if (!current)
          return res
            .status(400)
            .json({ error: "The proposed plan item no longer exists" });
        const knownIds = new Set(planItems.map((item) => item.id));
        const unknownDependency = resolution.dependencyIds.find(
          (dependencyId) => !knownIds.has(dependencyId),
        );
        if (unknownDependency)
          return res.status(400).json({
            error: `Dependency ${unknownDependency} is not part of this plan`,
          });
        if (resolution.dependencyIds.includes(current.id))
          return res
            .status(400)
            .json({ error: "A plan item cannot depend on itself" });
        planItems[resolution.index] = {
          ...current,
          name: resolution.name,
          workstream: resolution.workstream,
          ownerId: resolution.ownerId,
          startDate:
            resolution.decision === "EXCLUDED"
              ? current.startDate || null
              : resolution.startDate.toISOString().slice(0, 10),
          endDate:
            resolution.decision === "EXCLUDED"
              ? current.endDate || null
              : resolution.endDate.toISOString().slice(0, 10),
          dependencyIds: resolution.dependencyIds,
          reviewStatus:
            resolution.decision === "EXCLUDED" ? "EXCLUDED" : "CONFIRMED",
          dateBasis:
            resolution.decision === "EXCLUDED"
              ? current.dateBasis
              : "USER_CONFIRMED",
          reviewNote: resolution.reviewNote,
          reviewedAt: new Date(),
          reviewedBy: actor._id,
        };
        proposalPatch = {
          planItems:
            resolution.decision === "EXCLUDED"
              ? detachExcludedPlanDependencies(planItems, current.id).planItems
              : planItems,
        };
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
      if (input.patch.planItemResolution) {
        updated.validationIssues = [
          ...(existing.validationIssues || []).filter(
            (issue) => !String(issue.path || "").startsWith("planItems."),
          ),
          ...validateProposalConsistency(updated.proposal),
        ];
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
      .findOne({ _id: req.params.id, archived: { $ne: true } });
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
      const defaultPlanOwnerId = existing.ownerId || existing.createdBy;
      proposal.planItems = (proposal.planItems || []).map((item) => ({
        ...item,
        ownerId: item.ownerId || defaultPlanOwnerId,
      }));
      const now = new Date();
      const independentReview = {
        verdict: "NOT_RUN",
        summary: "Independent model review is not run for fixture imports.",
        findings: [],
      };
      const canonicalSpecId = `contract-spec-${createHash("sha256")
        .update(`${existing._id}:v${existing.version}`)
        .digest("hex")
        .slice(0, 24)}`;
      const canonicalSpec = buildCanonicalContractProjectSpec({
        importId: existing._id,
        proposalVersion: existing.version,
        proposal,
        profile: { mode: "DETERMINISTIC_FIXTURE", documents: [] },
        sourceUnits: [],
        validationIssues: [],
        questions: [],
        review: independentReview,
      });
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
            canonicalSpecId,
            independentReview,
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
              canonicalSpecId,
              independentReview,
              version: result.version,
              status: "PM_REVIEW",
              updatedAt: now,
            },
            $setOnInsert: { _id: `proposal-${randomUUID()}`, createdAt: now },
          },
          { upsert: true },
        ),
        db.collection("agentRuns").insertOne(run),
        db.collection("contractProjectSpecs").replaceOne(
          { _id: canonicalSpecId },
          {
            _id: canonicalSpecId,
            ...canonicalSpec,
            createdAt: now,
            updatedAt: now,
          },
          { upsert: true },
        ),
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
      .findOne({ _id: req.params.id, archived: { $ne: true } });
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

  router.post(
    "/contract-imports/:id/actions/approve-and-create",
    async (req, res) => {
      const actor = await requireAction(req, res, db, "contract.upload");
      if (!actor) return;
      const input = versionSchema.parse(req.body);
      const existing = await db
        .collection("contractImports")
        .findOne({ _id: req.params.id, archived: { $ne: true } });
      if (!existing)
        return res.status(404).json({ error: "Contract import not found" });

      try {
        const blockers = [
          ...getApprovalBlockers(
            existing.proposal,
            "operational",
            existing.validationIssues,
          ),
          ...getApprovalBlockers(
            existing.proposal,
            "impact",
            existing.validationIssues,
          ),
        ];
        const uniqueBlockers = [...new Set(blockers)];
        if (uniqueBlockers.length)
          throw new Error(
            `Resolve review blockers: ${uniqueBlockers.join("; ")}`,
          );

        const approved = approveImportAsOwner(existing, {
          actor,
          expectedVersion: input.expectedVersion,
        });
        approved.updatedAt = new Date();
        approved.stageHistory = [
          ...(existing.stageHistory || []),
          {
            state: approved.state,
            at: approved.updatedAt,
            actorId: actor._id,
            mode: "OWNER_LED",
          },
        ];
        await db
          .collection("contractImports")
          .replaceOne({ _id: existing._id }, approved);
        await recordAudit(
          db,
          actor,
          "contract.approve.owner",
          "contractImports",
          existing._id,
          "Contract owner approved the reviewed proposal and created live records",
          {
            version: approved.version,
            reviewScopes: ["operational", "impact"],
            reason: input.reason || null,
            testRun: process.env.ENABLE_AGENT_FIXTURES === "true",
          },
        );

        const ids = await materializeApprovedImport(db, approved, actor);
        const active = await db
          .collection("contractImports")
          .findOne({ _id: existing._id });
        return res.json({ data: { ...active, ...ids } });
      } catch (error) {
        return res.status(errorStatus(error)).json({ error: error.message });
      }
    },
  );

  router.post(
    "/contract-imports/:id/actions/resolve-validation",
    async (req, res) => {
      const actor = await requireAction(
        req,
        res,
        db,
        "contract.reviewOperational",
      );
      if (!actor) return;
      const input = validationResolutionSchema.parse(req.body);
      const existing = await db
        .collection("contractImports")
        .findOne({ _id: req.params.id, archived: { $ne: true } });
      if (!existing)
        return res.status(404).json({ error: "Contract import not found" });
      if (existing.state !== "PM_REVIEW")
        return res.status(409).json({
          error: "Validation items can only be resolved during owner review",
        });
      const ownerId = existing.ownerId || existing.createdBy;
      if (!ownerId || ownerId !== actor._id)
        return res.status(403).json({
          error: "Only the contract owner can resolve validation items",
        });
      if (Number(existing.version) !== Number(input.expectedVersion))
        return res.status(409).json({
          error: "The proposal changed; reload before resolving this item",
        });

      try {
        const sourceUnits = await db
          .collection("contractSourceUnits")
          .find({ importId: existing._id, archived: { $ne: true } })
          .toArray();
        let proposal;
        let acknowledgedIssue = null;
        if (input.decision === "ACKNOWLEDGE") {
          acknowledgedIssue = (existing.validationIssues || []).find(
            (issue) => issue.code === input.code && issue.path === input.path,
          );
          if (!acknowledgedIssue)
            return res.status(409).json({
              error: "The warning changed; reload before acknowledging it",
            });
          if (acknowledgedIssue.severity === "BLOCKER")
            return res.status(400).json({
              error:
                "Blocking validation issues must be corrected, sourced or excluded",
            });
          proposal = structuredClone(existing.proposal || {});
          proposal.reviewDecisions = [
            ...(proposal.reviewDecisions || []),
            {
              code: input.code,
              path: input.path,
              decision: "ACKNOWLEDGE",
              reason: input.reason,
              reviewedBy: actor._id,
              reviewedAt: new Date(),
            },
          ];
        } else {
          proposal = applyValidationResolution(
            existing.proposal,
            input,
            sourceUnits,
            actor,
          );
        }
        const sourceIssues = verifySourceBackedProposal(proposal, sourceUnits);
        const validationIssues = [
          ...(existing.validationIssues || []).filter(
            (issue) =>
              !sourceValidationIssueCodes.has(issue.code) &&
              !String(issue.path || "").startsWith("planItems.") &&
              !(
                acknowledgedIssue &&
                issue.code === acknowledgedIssue.code &&
                issue.path === acknowledgedIssue.path
              ),
          ),
          ...sourceIssues,
          ...validateProposalConsistency(proposal),
        ];
        const updated = applyProposalCorrection(
          existing,
          proposal,
          actor._id,
          input.expectedVersion,
        );
        updated.validationIssues = validationIssues;
        updated.humanQuestions = buildHumanQuestions(
          proposal,
          validationIssues,
        );
        const remainingBlockerCount = relevantValidationIssues(
          proposal,
          validationIssues,
        ).filter((issue) => issue.severity === "BLOCKER").length;

        await Promise.all([
          db
            .collection("contractImports")
            .replaceOne({ _id: existing._id }, updated),
          db.collection("extractionProposals").updateOne(
            { importId: existing._id },
            {
              $set: {
                proposal,
                validationIssues,
                questions: updated.humanQuestions,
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
                questions: updated.humanQuestions,
                status: updated.humanQuestions.length
                  ? "NEEDS_INPUT"
                  : "COMPLETED",
                updatedAt: new Date(),
              },
            },
          ),
          recordAudit(
            db,
            actor,
            "contract.validation.resolved",
            "contractImports",
            existing._id,
            "Contract owner resolved a validation item",
            {
              version: updated.version,
              path: input.path,
              decision: input.decision,
              sourceUnitId: input.sourceUnitId || null,
              reason: input.reason,
              remainingBlockerCount,
              testRun: process.env.ENABLE_AGENT_FIXTURES === "true",
            },
          ),
        ]);
        return res.json({ data: updated, meta: { remainingBlockerCount } });
      } catch (error) {
        return res.status(errorStatus(error)).json({ error: error.message });
      }
    },
  );

  router.get("/contract-imports/:id/source-suggestions", async (req, res) => {
    const actor = await requireAction(
      req,
      res,
      db,
      "contract.reviewOperational",
    );
    if (!actor) return;
    const input = sourceSuggestionQuerySchema.parse(req.query);
    const existing = await db
      .collection("contractImports")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!existing)
      return res.status(404).json({ error: "Contract import not found" });
    const ownerId = existing.ownerId || existing.createdBy;
    if (!ownerId || ownerId !== actor._id)
      return res.status(403).json({
        error: "Only the contract owner can resolve validation items",
      });
    try {
      const sourceUnits = await db
        .collection("contractSourceUnits")
        .find({ importId: existing._id, archived: { $ne: true } })
        .toArray();
      return res.json({
        data: suggestValidationSources(
          existing.proposal,
          input.path,
          sourceUnits,
        ),
      });
    } catch (error) {
      return res.status(errorStatus(error)).json({ error: error.message });
    }
  });

  router.post(
    "/contract-imports/:id/actions/recheck-sources",
    async (req, res) => {
      const actor = await requireAction(
        req,
        res,
        db,
        "contract.reviewOperational",
      );
      if (!actor) return;
      const input = versionSchema.parse(req.body);
      const existing = await db
        .collection("contractImports")
        .findOne({ _id: req.params.id, archived: { $ne: true } });
      if (!existing)
        return res.status(404).json({ error: "Contract import not found" });
      if (existing.state !== "PM_REVIEW")
        return res.status(409).json({
          error: "Sources can only be rechecked during owner review",
        });
      const ownerId = existing.ownerId || existing.createdBy;
      if (!ownerId || ownerId !== actor._id)
        return res.status(403).json({
          error: "Only the contract owner can recheck proposal sources",
        });
      if (Number(existing.version) !== Number(input.expectedVersion))
        return res
          .status(409)
          .json({ error: "The proposal changed; reload before rechecking" });

      const sourceUnits = await db
        .collection("contractSourceUnits")
        .find({ importId: existing._id })
        .toArray();
      if (!sourceUnits.length)
        return res.status(409).json({
          error: "No parsed source units are available for this import",
        });

      const proposal = normalizeProjectBoundaryMilestones(
        repairProposalSourceRefs(existing.proposal, sourceUnits),
      );
      const sourceIssues = verifySourceBackedProposal(proposal, sourceUnits);
      const validationIssues = [
        ...(existing.validationIssues || []).filter(
          (issue) =>
            !sourceValidationIssueCodes.has(issue.code) &&
            !String(issue.path || "").startsWith("planItems."),
        ),
        ...sourceIssues,
        ...validateProposalConsistency(proposal),
      ];
      const updated = applyProposalCorrection(
        existing,
        proposal,
        actor._id,
        input.expectedVersion,
      );
      updated.validationIssues = validationIssues;
      updated.humanQuestions = buildHumanQuestions(
        updated.proposal,
        validationIssues,
      );

      await Promise.all([
        db
          .collection("contractImports")
          .replaceOne({ _id: existing._id }, updated),
        db.collection("extractionProposals").updateOne(
          { importId: existing._id },
          {
            $set: {
              proposal: updated.proposal,
              validationIssues,
              questions: updated.humanQuestions,
              version: updated.version,
              updatedAt: new Date(),
              updatedBy: actor._id,
            },
          },
          { upsert: true },
        ),
        recordAudit(
          db,
          actor,
          "contract.sources.rechecked",
          "contractImports",
          existing._id,
          "Proposal citations rechecked against parsed source units",
          {
            version: updated.version,
            sourceIssueCount: sourceIssues.length,
            reason: input.reason || null,
            testRun: process.env.ENABLE_AGENT_FIXTURES === "true",
          },
        ),
      ]);
      return res.json({
        data: updated,
        meta: { sourceIssueCount: sourceIssues.length },
      });
    },
  );

  router.post(
    "/contract-imports/:id/actions/rebuild-plan",
    async (req, res) => {
      const actor = await requireAction(
        req,
        res,
        db,
        "contract.reviewOperational",
      );
      if (!actor) return;
      const input = versionSchema.parse(req.body);
      const existing = await db
        .collection("contractImports")
        .findOne({ _id: req.params.id, archived: { $ne: true } });
      if (!existing)
        return res.status(404).json({ error: "Contract import not found" });
      if (existing.state !== "PM_REVIEW")
        return res.status(409).json({
          error:
            "The delivery plan can only be rebuilt during operational review",
        });
      if (Number(existing.version) !== Number(input.expectedVersion))
        return res
          .status(409)
          .json({ error: "The proposal changed; reload before rebuilding" });
      if (contractProcessor() !== "gemini" || !process.env.GEMINI_API_KEY)
        return res.status(503).json({
          error: "Gemini must be configured to rebuild the delivery plan",
        });

      try {
        const units = await db
          .collection("contractSourceUnits")
          .find({ importId: existing._id })
          .toArray();
        if (!units.length)
          return res.status(409).json({
            error: "No parsed source units are available for this import",
          });
        const routedUnits = routeSourceUnits(units);
        const { runGeminiPlanningSynthesis, runGeminiSpecialists } =
          await import("./gemini-specialist-agents.mjs");
        const extracted = await runGeminiSpecialists({
          importId: existing._id,
          sourceUnits: routedUnits,
          specialistNames: ["planning"],
        });
        const synthesis = await runGeminiPlanningSynthesis({
          importId: existing._id,
          results: {
            planning: extracted.results.planning,
            project: {
              documents:
                existing.authorityOrder ||
                existing.documentProfile?.documents ||
                [],
              facts: Object.entries(existing.proposal?.project || {}).map(
                ([field, value]) => ({
                  field,
                  value: value?.value ?? null,
                  sourceRefs: value?.sourceRefs || [],
                }),
              ),
            },
            schedule: {
              scheduleItems: existing.proposal?.events || [],
            },
          },
          sourceUnits: routedUnits,
        });
        if (!synthesis.result.activities?.length)
          return res.status(422).json({
            error:
              "The source did not provide enough grounded detail to rebuild a delivery plan",
          });

        const proposal = mergePlanningUpgrade(
          existing.proposal,
          synthesis.result.activities,
          routedUnits,
        );
        const defaultPlanOwnerId = existing.ownerId || existing.createdBy;
        proposal.planItems = (proposal.planItems || []).map((item) => ({
          ...item,
          ownerId: item.ownerId || defaultPlanOwnerId,
        }));
        const validationIssues = [
          ...(existing.validationIssues || []).filter(
            (issue) => !String(issue.path || "").startsWith("planItems."),
          ),
          ...validateProposalConsistency(proposal),
        ];
        const updated = applyProposalCorrection(
          existing,
          { planItems: proposal.planItems },
          actor._id,
          input.expectedVersion,
        );
        updated.validationIssues = validationIssues;
        updated.humanQuestions = buildHumanQuestions(
          updated.proposal,
          validationIssues,
        );
        updated.documentProfile = {
          ...(existing.documentProfile || {}),
          planningOpenQuestions: synthesis.result.openQuestions || [],
        };

        await Promise.all([
          db
            .collection("contractImports")
            .replaceOne({ _id: existing._id }, updated),
          db.collection("extractionProposals").updateOne(
            { importId: existing._id },
            {
              $set: {
                proposal: updated.proposal,
                profile: updated.documentProfile,
                validationIssues,
                questions: updated.humanQuestions,
                version: updated.version,
                updatedAt: new Date(),
                updatedBy: actor._id,
              },
            },
            { upsert: true },
          ),
          ...[...extracted.receipts, ...synthesis.receipts].map((receipt) =>
            db
              .collection("agentRuns")
              .replaceOne({ _id: receipt._id }, receipt, { upsert: true }),
          ),
          recordAudit(
            db,
            actor,
            "contract.plan.rebuilt",
            "contractImports",
            existing._id,
            "Delivery plan rebuilt from existing source units",
            {
              version: updated.version,
              activityCount: updated.proposal.planItems.length,
              testRun: false,
            },
          ),
        ]);
        return res.json({ data: updated });
      } catch (error) {
        return res.status(errorStatus(error)).json({ error: error.message });
      }
    },
  );

  router.post(
    "/contract-imports/:id/actions/confirm-dated-plan",
    async (req, res) => {
      const actor = await requireAction(
        req,
        res,
        db,
        "contract.reviewOperational",
      );
      if (!actor) return;
      const input = versionSchema.parse(req.body);
      const existing = await db
        .collection("contractImports")
        .findOne({ _id: req.params.id, archived: { $ne: true } });
      if (!existing)
        return res.status(404).json({ error: "Contract import not found" });
      if (existing.state !== "PM_REVIEW")
        return res.status(409).json({
          error: "Plan timing can only be confirmed during operational review",
        });
      if (Number(existing.version) !== Number(input.expectedVersion))
        return res
          .status(409)
          .json({ error: "The proposal changed; reload before confirming" });

      const confirmation = confirmDatedPlanItems(
        existing.proposal?.planItems,
        actor,
      );
      if (!confirmation.confirmedCount)
        return res.status(409).json({
          error:
            "There are no dated planning assumptions awaiting confirmation",
        });
      const updated = applyProposalCorrection(
        existing,
        { planItems: confirmation.planItems },
        actor._id,
        input.expectedVersion,
      );
      updated.validationIssues = [
        ...(existing.validationIssues || []).filter(
          (issue) => !String(issue.path || "").startsWith("planItems."),
        ),
        ...validateProposalConsistency(updated.proposal),
      ];
      updated.humanQuestions = buildHumanQuestions(
        updated.proposal,
        updated.validationIssues,
      );

      await Promise.all([
        db
          .collection("contractImports")
          .replaceOne({ _id: existing._id }, updated),
        db.collection("extractionProposals").updateOne(
          { importId: existing._id },
          {
            $set: {
              proposal: updated.proposal,
              validationIssues: updated.validationIssues,
              questions: updated.humanQuestions,
              version: updated.version,
              updatedAt: new Date(),
              updatedBy: actor._id,
            },
          },
          { upsert: true },
        ),
        recordAudit(
          db,
          actor,
          "contract.plan.bulkConfirmed",
          "contractImports",
          existing._id,
          "Dated planning assumptions confirmed",
          {
            version: updated.version,
            confirmedCount: confirmation.confirmedCount,
            reason: input.reason || null,
            testRun: false,
          },
        ),
      ]);
      return res.json({
        data: updated,
        meta: { confirmedCount: confirmation.confirmedCount },
      });
    },
  );

  router.post(
    "/contract-imports/:id/actions/accept-all-plans",
    async (req, res) => {
      const actor = await requireAction(
        req,
        res,
        db,
        "contract.reviewOperational",
      );
      if (!actor) return;
      const input = versionSchema.parse(req.body);
      const existing = await db
        .collection("contractImports")
        .findOne({ _id: req.params.id, archived: { $ne: true } });
      if (!existing)
        return res.status(404).json({ error: "Contract import not found" });
      if (existing.state !== "PM_REVIEW")
        return res.status(409).json({
          error: "Plans can only be accepted during owner review",
        });
      const ownerId = existing.ownerId || existing.createdBy;
      if (!ownerId || ownerId !== actor._id)
        return res.status(403).json({
          error: "Only the contract owner can accept the complete plan",
        });
      if (Number(existing.version) !== Number(input.expectedVersion))
        return res
          .status(409)
          .json({ error: "The proposal changed; reload before accepting" });

      const acceptance = acceptAllPlanItems(
        existing.proposal?.planItems,
        actor,
      );
      if (!acceptance.acceptedCount)
        return res.status(409).json({
          error: "There are no included delivery plans to accept",
        });
      const updated = applyProposalCorrection(
        existing,
        { planItems: acceptance.planItems },
        actor._id,
        input.expectedVersion,
      );
      updated.validationIssues = [
        ...(existing.validationIssues || []).filter(
          (issue) => !String(issue.path || "").startsWith("planItems."),
        ),
        ...validateProposalConsistency(updated.proposal),
      ];
      updated.humanQuestions = buildHumanQuestions(
        updated.proposal,
        updated.validationIssues,
      );

      await Promise.all([
        db
          .collection("contractImports")
          .replaceOne({ _id: existing._id }, updated),
        db.collection("extractionProposals").updateOne(
          { importId: existing._id },
          {
            $set: {
              proposal: updated.proposal,
              validationIssues: updated.validationIssues,
              questions: updated.humanQuestions,
              version: updated.version,
              updatedAt: new Date(),
              updatedBy: actor._id,
            },
          },
          { upsert: true },
        ),
        recordAudit(
          db,
          actor,
          "contract.plan.bulkAccepted",
          "contractImports",
          existing._id,
          "Contract owner accepted all included delivery plans",
          {
            version: updated.version,
            acceptedCount: acceptance.acceptedCount,
            assignedCount: acceptance.assignedCount,
            confirmedCount: acceptance.confirmedCount,
            unresolvedCount: acceptance.unresolvedCount,
            reason: input.reason || null,
            testRun: process.env.ENABLE_AGENT_FIXTURES === "true",
          },
        ),
      ]);
      return res.json({
        data: updated,
        meta: {
          acceptedCount: acceptance.acceptedCount,
          assignedCount: acceptance.assignedCount,
          confirmedCount: acceptance.confirmedCount,
          unresolvedCount: acceptance.unresolvedCount,
        },
      });
    },
  );

  router.post("/contract-imports/:id/actions/retry", async (req, res) => {
    const actor = await requireAction(req, res, db, "contract.retry");
    if (!actor) return;
    const input = z
      .object({ reason: z.string().trim().min(8).max(1000) })
      .parse(req.body);
    const existing = await db
      .collection("contractImports")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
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
