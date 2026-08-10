import express from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { can, canAction } from "./catalog.mjs";
import { actorFrom, recordAudit } from "./request-context.mjs";
import {
  normaliseCompanyNumber,
  normaliseEmail,
  normaliseWebsiteDomain,
  prepareCompanyImport,
  summariseCompanyImport,
} from "./outreach-intelligence.mjs";

const idFor = (prefix) => `${prefix}-${randomUUID()}`;
const blankToUndefined = (value) =>
  value === null || String(value ?? "").trim() === "" ? undefined : value;
const optionalText = (max = 500) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).optional());
const optionalEmail = z.preprocess(
  blankToUndefined,
  z.string().trim().email().max(320).optional(),
);
const dateValue = z
  .union([z.string().datetime({ offset: true }), z.date()])
  .transform((value) => (value instanceof Date ? value : new Date(value)));
const optionalDate = z.preprocess(blankToUndefined, dateValue.optional());

export const outreachStages = [
  "TO_CONTACT",
  "CONTACTED",
  "AWAITING_RESPONSE",
  "RESPONDED",
  "QUALIFIED",
  "ONBOARDED",
  "ACTIVE_SUPPORT",
  "COMPLETED",
  "DECLINED",
  "INELIGIBLE",
];

const companySchema = z
  .object({
    organisationId: optionalText(120),
    companyName: optionalText(300),
    companyNumber: optionalText(40),
    website: optionalText(500),
    sector: optionalText(160),
    city: optionalText(120),
    ownerId: z.string().trim().min(2).max(120),
    stage: z.enum(outreachStages).default("TO_CONTACT"),
    eligibilityStatus: z
      .enum(["UNKNOWN", "PENDING", "ELIGIBLE", "INELIGIBLE"])
      .default("UNKNOWN"),
    onboardingStatus: z
      .enum(["NOT_STARTED", "IN_PROGRESS", "COMPLETE"])
      .default("NOT_STARTED"),
    notes: optionalText(3000),
    primaryContactName: optionalText(200),
    primaryContactEmail: optionalEmail,
    primaryContactRole: optionalText(200),
    primaryContactPhone: optionalText(60),
  })
  .refine((value) => value.organisationId || value.companyName, {
    message: "Select an organisation or provide a company name",
    path: ["companyName"],
  });

const companyPatchSchema = z
  .object({
    stage: z.enum(outreachStages).optional(),
    ownerId: optionalText(120),
    eligibilityStatus: z
      .enum(["UNKNOWN", "PENDING", "ELIGIBLE", "INELIGIBLE"])
      .optional(),
    onboardingStatus: z
      .enum(["NOT_STARTED", "IN_PROGRESS", "COMPLETE"])
      .optional(),
    notes: optionalText(3000),
    tags: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  });

const contactSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: optionalEmail,
  role: optionalText(200),
  phone: optionalText(60),
  isPrimary: z.boolean().default(false),
  consentStatus: z
    .enum(["UNKNOWN", "LEGITIMATE_INTEREST", "CONSENTED", "OPTED_OUT"])
    .default("UNKNOWN"),
  notes: optionalText(2000),
});

const interactionSchema = z.object({
  type: z.enum([
    "EMAIL_SENT",
    "EMAIL_RECEIVED",
    "CALL",
    "MEETING",
    "LINKEDIN",
    "EVENT_INVITE",
    "EVENT_ATTENDANCE",
    "REFERRAL",
    "NOTE",
  ]),
  occurredAt: dateValue,
  contactId: optionalText(120),
  subject: optionalText(300),
  notes: z.string().trim().min(1).max(5000),
  direction: z.enum(["INBOUND", "OUTBOUND", "INTERNAL"]).default("INTERNAL"),
  responseStatus: z
    .enum(["NOT_APPLICABLE", "AWAITING_RESPONSE", "RESPONDED", "NO_RESPONSE"])
    .default("NOT_APPLICABLE"),
  nextAction: optionalText(500),
  followUpAt: optionalDate,
  confidentiality: z
    .enum(["INTERNAL", "RESTRICTED", "PUBLIC"])
    .default("INTERNAL"),
});

const supportSchema = z.object({
  type: z.enum([
    "ADVISORY_SESSION",
    "DIAGNOSTIC",
    "WORKSHOP",
    "MENTORING",
    "REFERRAL",
    "FUNDING_SUPPORT",
    "NETWORKING_SUPPORT",
    "OTHER",
  ]),
  occurredAt: dateValue,
  contactId: optionalText(120),
  durationMinutes: z.number().int().min(1).max(1440),
  method: z.enum(["IN_PERSON", "ONLINE", "PHONE", "EMAIL", "OTHER"]),
  need: z.string().trim().min(1).max(2000),
  intervention: z.string().trim().min(1).max(5000),
  actions: optionalText(3000),
  outcome: optionalText(3000),
  evidence: optionalText(1000),
  indicatorCode: optionalText(120),
  reportable: z.boolean().default(true),
  confidentiality: z
    .enum(["INTERNAL", "RESTRICTED", "PUBLIC"])
    .default("INTERNAL"),
});

const importPreviewSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  rows: z.array(z.object({}).passthrough()).min(1).max(500),
});

const escapeRegex = (value = "") =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function projectFor(db, id) {
  return db
    .collection("projects")
    .findOne({ _id: id, archived: { $ne: true } });
}

async function requireProject(req, res, db, write = false) {
  const actor = await actorFrom(req, db);
  if (!can(actor.role, "read", "projects")) {
    res.status(403).json({ error: "Not permitted to view this project" });
    return null;
  }
  if (write && !canAction(actor.role, "project.manageOutreach")) {
    res.status(403).json({ error: "Not permitted to manage project outreach" });
    return null;
  }
  const project = await projectFor(db, req.params.id);
  if (!project) {
    res.status(404).json({ error: "Project not found" });
    return null;
  }
  return { actor, project };
}

async function companyFor(db, projectId, companyId) {
  return db.collection("projectCompanies").findOne({
    _id: companyId,
    projectId,
    archived: { $ne: true },
  });
}

async function hydrateCompanyRows(db, rows) {
  if (!rows.length) return [];
  const companyIds = rows.map((row) => row._id);
  const [contacts, interactions, support, tasks] = await Promise.all([
    db
      .collection("projectContacts")
      .find({ projectCompanyId: { $in: companyIds }, archived: { $ne: true } })
      .sort({ isPrimary: -1, createdAt: 1 })
      .toArray(),
    db
      .collection("projectInteractions")
      .find({ projectCompanyId: { $in: companyIds }, archived: { $ne: true } })
      .sort({ occurredAt: -1 })
      .toArray(),
    db
      .collection("supportActivities")
      .find({ projectCompanyId: { $in: companyIds }, archived: { $ne: true } })
      .sort({ occurredAt: -1 })
      .toArray(),
    db
      .collection("tasks")
      .find({
        projectCompanyId: { $in: companyIds },
        archived: { $ne: true },
        status: { $ne: "Completed" },
      })
      .sort({ dueDate: 1 })
      .toArray(),
  ]);
  return rows.map((row) => {
    const rowContacts = contacts.filter(
      (item) => item.projectCompanyId === row._id,
    );
    const rowInteractions = interactions.filter(
      (item) => item.projectCompanyId === row._id,
    );
    const rowSupport = support.filter(
      (item) => item.projectCompanyId === row._id,
    );
    const nextTask = tasks.find((item) => item.projectCompanyId === row._id);
    return {
      ...row,
      primaryContact:
        rowContacts.find((item) => item.isPrimary) || rowContacts[0] || null,
      contactCount: rowContacts.length,
      interactionCount: rowInteractions.length,
      supportActivityCount: rowSupport.length,
      totalSupportMinutes: rowSupport.reduce(
        (total, item) => total + Number(item.durationMinutes || 0),
        0,
      ),
      latestInteraction: rowInteractions[0] || null,
      latestSupportActivity: rowSupport[0] || null,
      nextFollowUpAt: nextTask?.dueDate || row.nextFollowUpAt || null,
      nextAction: nextTask?.title || row.nextAction || null,
    };
  });
}

async function companyDetail(db, company) {
  const [organisation, contacts, interactions, supportActivities, tasks] =
    await Promise.all([
      db.collection("organisations").findOne({ _id: company.organisationId }),
      db
        .collection("projectContacts")
        .find({ projectCompanyId: company._id, archived: { $ne: true } })
        .sort({ isPrimary: -1, createdAt: 1 })
        .toArray(),
      db
        .collection("projectInteractions")
        .find({ projectCompanyId: company._id, archived: { $ne: true } })
        .sort({ occurredAt: -1 })
        .limit(100)
        .toArray(),
      db
        .collection("supportActivities")
        .find({ projectCompanyId: company._id, archived: { $ne: true } })
        .sort({ occurredAt: -1 })
        .limit(100)
        .toArray(),
      db
        .collection("tasks")
        .find({ projectCompanyId: company._id, archived: { $ne: true } })
        .sort({ dueDate: 1 })
        .limit(100)
        .toArray(),
    ]);
  return {
    ...company,
    organisation,
    contacts,
    interactions,
    supportActivities,
    tasks,
    totalSupportMinutes: supportActivities.reduce(
      (total, item) => total + Number(item.durationMinutes || 0),
      0,
    ),
  };
}

async function matchImportRows(db, projectId, rows) {
  const [organisations, contacts, existingProjectLinks] = await Promise.all([
    db
      .collection("organisations")
      .find(
        { archived: { $ne: true } },
        {
          projection: {
            name: 1,
            companyNumber: 1,
            website: 1,
            primaryContact: 1,
          },
        },
      )
      .toArray(),
    db
      .collection("projectContacts")
      .find(
        { archived: { $ne: true }, email: { $exists: true } },
        { projection: { organisationId: 1, email: 1 } },
      )
      .toArray(),
    db
      .collection("projectCompanies")
      .find(
        { projectId, archived: { $ne: true } },
        { projection: { organisationId: 1 } },
      )
      .toArray(),
  ]);
  return prepareCompanyImport({
    rows,
    organisations,
    contacts,
    existingProjectLinks,
  });
}

function organisationFromRow(row, ownerId, actorId) {
  const now = new Date();
  return {
    _id: idFor("org"),
    name: row.companyName,
    ...(row.companyNumber
      ? {
          companyNumber: row.companyNumber,
          companyNumberNormalised: normaliseCompanyNumber(row.companyNumber),
        }
      : {}),
    ...(row.website
      ? {
          website: row.website,
          websiteDomain: normaliseWebsiteDomain(row.website),
        }
      : {}),
    sector: row.sector || "Not specified",
    stage: "Prospect",
    ...(row.city ? { city: row.city } : {}),
    relationshipOwnerId: ownerId,
    createdAt: now,
    updatedAt: now,
    createdBy: actorId,
  };
}

function projectCompanyFromRow({
  projectId,
  organisationId,
  row,
  ownerId,
  actorId,
  importId,
}) {
  const now = new Date();
  return {
    _id: idFor("pco"),
    projectId,
    organisationId,
    ownerId,
    stage: outreachStages.includes(row.stage) ? row.stage : "TO_CONTACT",
    eligibilityStatus: row.eligibilityStatus || "UNKNOWN",
    onboardingStatus: row.onboardingStatus || "NOT_STARTED",
    tags: [],
    ...(row.notes ? { notes: row.notes } : {}),
    ...(importId ? { importId, importRowNumber: row.rowNumber } : {}),
    createdAt: now,
    updatedAt: now,
    createdBy: actorId,
  };
}

function contactFromRow({
  projectId,
  projectCompanyId,
  organisationId,
  row,
  actorId,
  isPrimary = true,
}) {
  if (!row.contactName && !row.contactEmail) return null;
  const now = new Date();
  return {
    _id: idFor("contact"),
    projectId,
    projectCompanyId,
    organisationId,
    name: row.contactName || row.contactEmail,
    ...(row.contactEmail ? { email: normaliseEmail(row.contactEmail) } : {}),
    ...(row.contactRole ? { role: row.contactRole } : {}),
    ...(row.primaryContactPhone ? { phone: row.primaryContactPhone } : {}),
    isPrimary,
    consentStatus: row.consentStatus || "UNKNOWN",
    createdAt: now,
    updatedAt: now,
    createdBy: actorId,
  };
}

export function createOutreachRouter(db) {
  const router = express.Router();

  router.get("/projects/:id/outreach", async (req, res) => {
    const context = await requireProject(req, res, db);
    if (!context) return;
    const q = String(req.query.q || "").trim();
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const baseMatch = {
      projectId: req.params.id,
      archived: { $ne: true },
      ...(req.query.stage ? { stage: req.query.stage } : {}),
      ...(req.query.ownerId ? { ownerId: req.query.ownerId } : {}),
    };
    let contactCompanyIds = [];
    if (q) {
      const regex = new RegExp(escapeRegex(q), "i");
      contactCompanyIds = await db
        .collection("projectContacts")
        .distinct("projectCompanyId", {
          projectId: req.params.id,
          archived: { $ne: true },
          $or: [{ name: regex }, { email: regex }, { role: regex }],
        });
    }
    const pipeline = [
      { $match: baseMatch },
      {
        $lookup: {
          from: "organisations",
          localField: "organisationId",
          foreignField: "_id",
          as: "organisationRows",
        },
      },
      { $set: { organisation: { $arrayElemAt: ["$organisationRows", 0] } } },
      { $unset: "organisationRows" },
      ...(q
        ? [
            {
              $match: {
                $or: [
                  { "organisation.name": new RegExp(escapeRegex(q), "i") },
                  {
                    "organisation.companyNumber": new RegExp(
                      escapeRegex(q),
                      "i",
                    ),
                  },
                  {
                    "organisation.website": new RegExp(escapeRegex(q), "i"),
                  },
                  { _id: { $in: contactCompanyIds } },
                ],
              },
            },
          ]
        : []),
      {
        $facet: {
          rows: [
            { $sort: { updatedAt: -1, createdAt: -1 } },
            { $skip: offset },
            { $limit: limit },
          ],
          count: [{ $count: "value" }],
        },
      },
    ];
    const [result = { rows: [], count: [] }, stageRows] = await Promise.all([
      db.collection("projectCompanies").aggregate(pipeline).next(),
      db
        .collection("projectCompanies")
        .aggregate([
          {
            $match: {
              projectId: req.params.id,
              archived: { $ne: true },
            },
          },
          { $group: { _id: "$stage", count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);
    const data = await hydrateCompanyRows(db, result.rows || []);
    res.json({
      data,
      meta: {
        total: result.count?.[0]?.value || 0,
        limit,
        offset,
        stages: Object.fromEntries(
          stageRows.map((row) => [row._id, row.count]),
        ),
      },
    });
  });

  router.post("/projects/:id/companies", async (req, res) => {
    const context = await requireProject(req, res, db, true);
    if (!context) return;
    const input = companySchema.parse(req.body);
    let organisation = input.organisationId
      ? await db.collection("organisations").findOne({
          _id: input.organisationId,
          archived: { $ne: true },
        })
      : null;
    if (input.organisationId && !organisation)
      return res.status(404).json({ error: "Organisation not found" });

    if (!organisation) {
      const [prepared] = await matchImportRows(db, req.params.id, [
        {
          companyName: input.companyName,
          companyNumber: input.companyNumber,
          website: input.website,
          sector: input.sector,
          city: input.city,
          contactName: input.primaryContactName,
          contactEmail: input.primaryContactEmail,
          contactRole: input.primaryContactRole,
        },
      ]);
      if (prepared.status === "ALREADY_LINKED")
        return res
          .status(409)
          .json({ error: "This company is already linked to the project" });
      if (["INVALID", "CONFLICT"].includes(prepared.status))
        return res.status(400).json({ error: prepared.errors.join(". ") });
      if (prepared.status === "MATCHED")
        organisation = await db
          .collection("organisations")
          .findOne({ _id: prepared.organisationId });
    }

    const session = db.client.startSession();
    let company;
    let contact;
    try {
      await session.withTransaction(async () => {
        if (!organisation) {
          organisation = organisationFromRow(
            {
              companyName: input.companyName,
              companyNumber: input.companyNumber,
              website: input.website,
              sector: input.sector,
              city: input.city,
            },
            input.ownerId,
            context.actor._id,
          );
          await db
            .collection("organisations")
            .insertOne(organisation, { session });
        }
        const duplicate = await db.collection("projectCompanies").findOne(
          {
            projectId: req.params.id,
            organisationId: organisation._id,
            archived: { $ne: true },
          },
          { session },
        );
        if (duplicate) {
          const error = new Error(
            "This company is already linked to the project",
          );
          error.status = 409;
          throw error;
        }
        company = projectCompanyFromRow({
          projectId: req.params.id,
          organisationId: organisation._id,
          row: input,
          ownerId: input.ownerId,
          actorId: context.actor._id,
        });
        await db.collection("projectCompanies").insertOne(company, { session });
        contact = contactFromRow({
          projectId: req.params.id,
          projectCompanyId: company._id,
          organisationId: organisation._id,
          row: {
            contactName: input.primaryContactName,
            contactEmail: input.primaryContactEmail,
            contactRole: input.primaryContactRole,
            primaryContactPhone: input.primaryContactPhone,
          },
          actorId: context.actor._id,
        });
        if (contact) {
          await db
            .collection("projectContacts")
            .insertOne(contact, { session });
          await db.collection("organisations").updateOne(
            { _id: organisation._id },
            {
              $set: {
                primaryContact: {
                  name: contact.name,
                  email: contact.email || "",
                  phone: contact.phone || "",
                  role: contact.role || "",
                },
                updatedAt: new Date(),
              },
            },
            { session },
          );
        }
        await recordAudit(
          db,
          context.actor,
          "project.outreach.companyAdded",
          "projectCompanies",
          company._id,
          `${organisation.name} added to ${context.project.name}`,
          { projectId: req.params.id, organisationId: organisation._id },
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
    res.status(201).json({
      data: { ...company, organisation, primaryContact: contact || null },
    });
  });

  router.get("/projects/:id/companies/:companyId", async (req, res) => {
    const context = await requireProject(req, res, db);
    if (!context) return;
    const company = await companyFor(db, req.params.id, req.params.companyId);
    if (!company)
      return res.status(404).json({ error: "Project company not found" });
    res.json({ data: await companyDetail(db, company) });
  });

  router.patch("/projects/:id/companies/:companyId", async (req, res) => {
    const context = await requireProject(req, res, db, true);
    if (!context) return;
    const patch = companyPatchSchema.parse(req.body);
    const data = await db.collection("projectCompanies").findOneAndUpdate(
      {
        _id: req.params.companyId,
        projectId: req.params.id,
        archived: { $ne: true },
      },
      {
        $set: {
          ...patch,
          updatedAt: new Date(),
          updatedBy: context.actor._id,
        },
      },
      { returnDocument: "after" },
    );
    if (!data)
      return res.status(404).json({ error: "Project company not found" });
    await recordAudit(
      db,
      context.actor,
      "project.outreach.companyUpdated",
      "projectCompanies",
      data._id,
      "Project company outreach status updated",
      { fields: Object.keys(patch), projectId: req.params.id },
    );
    res.json({ data });
  });

  router.post(
    "/projects/:id/companies/:companyId/contacts",
    async (req, res) => {
      const context = await requireProject(req, res, db, true);
      if (!context) return;
      const input = contactSchema.parse(req.body);
      const company = await companyFor(db, req.params.id, req.params.companyId);
      if (!company)
        return res.status(404).json({ error: "Project company not found" });
      const existingCount = await db
        .collection("projectContacts")
        .countDocuments({
          projectCompanyId: company._id,
          archived: { $ne: true },
        });
      const contact = contactFromRow({
        projectId: req.params.id,
        projectCompanyId: company._id,
        organisationId: company.organisationId,
        row: {
          contactName: input.name,
          contactEmail: input.email,
          contactRole: input.role,
          primaryContactPhone: input.phone,
          consentStatus: input.consentStatus,
        },
        actorId: context.actor._id,
        isPrimary: input.isPrimary || existingCount === 0,
      });
      contact.notes = input.notes;
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          if (contact.isPrimary)
            await db
              .collection("projectContacts")
              .updateMany(
                { projectCompanyId: company._id, archived: { $ne: true } },
                { $set: { isPrimary: false, updatedAt: new Date() } },
                { session },
              );
          await db
            .collection("projectContacts")
            .insertOne(contact, { session });
          if (contact.isPrimary)
            await db.collection("organisations").updateOne(
              { _id: company.organisationId },
              {
                $set: {
                  primaryContact: {
                    name: contact.name,
                    email: contact.email || "",
                    phone: contact.phone || "",
                    role: contact.role || "",
                  },
                  updatedAt: new Date(),
                },
              },
              { session },
            );
          await recordAudit(
            db,
            context.actor,
            "project.outreach.contactAdded",
            "projectContacts",
            contact._id,
            `${contact.name} added as a project contact`,
            { projectId: req.params.id, projectCompanyId: company._id },
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      res.status(201).json({ data: contact });
    },
  );

  router.post(
    "/projects/:id/companies/:companyId/interactions",
    async (req, res) => {
      const context = await requireProject(req, res, db, true);
      if (!context) return;
      const input = interactionSchema.parse(req.body);
      const company = await companyFor(db, req.params.id, req.params.companyId);
      if (!company)
        return res.status(404).json({ error: "Project company not found" });
      if (input.contactId) {
        const contact = await db.collection("projectContacts").findOne({
          _id: input.contactId,
          projectCompanyId: company._id,
          archived: { $ne: true },
        });
        if (!contact)
          return res
            .status(400)
            .json({ error: "Contact is not linked to this company" });
      }
      const now = new Date();
      const interaction = {
        _id: idFor("interaction"),
        projectId: req.params.id,
        projectCompanyId: company._id,
        organisationId: company.organisationId,
        ownerId: company.ownerId || context.actor._id,
        ...input,
        createdAt: now,
        updatedAt: now,
        createdBy: context.actor._id,
        source: "MANUAL",
      };
      const responded =
        input.direction === "INBOUND" || input.responseStatus === "RESPONDED";
      const task =
        input.followUpAt && input.nextAction
          ? {
              _id: idFor("task"),
              title: input.nextAction,
              type: "Follow-up",
              ownerId: company.ownerId || context.actor._id,
              status: "Not started",
              priority: "Medium",
              dueDate: input.followUpAt,
              description: `Follow-up created from ${input.type.replaceAll("_", " ").toLowerCase()}: ${input.subject || input.notes}`,
              projectId: req.params.id,
              organisationId: company.organisationId,
              projectCompanyId: company._id,
              ...(input.contactId ? { contactId: input.contactId } : {}),
              interactionId: interaction._id,
              createdAt: now,
              updatedAt: now,
              createdBy: context.actor._id,
            }
          : null;
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          await db
            .collection("projectInteractions")
            .insertOne(interaction, { session });
          if (task) await db.collection("tasks").insertOne(task, { session });
          const set = {
            lastContactAt: input.occurredAt,
            latestInteractionType: input.type,
            updatedAt: now,
            updatedBy: context.actor._id,
            ...(responded ? { lastResponseAt: input.occurredAt } : {}),
            ...(input.followUpAt
              ? {
                  nextFollowUpAt: input.followUpAt,
                  nextAction: input.nextAction,
                }
              : {}),
          };
          if (
            responded &&
            ["TO_CONTACT", "CONTACTED", "AWAITING_RESPONSE"].includes(
              company.stage,
            )
          )
            set.stage = "RESPONDED";
          else if (
            input.responseStatus === "AWAITING_RESPONSE" &&
            ["TO_CONTACT", "CONTACTED"].includes(company.stage)
          )
            set.stage = "AWAITING_RESPONSE";
          else if (company.stage === "TO_CONTACT") set.stage = "CONTACTED";
          await db
            .collection("projectCompanies")
            .updateOne({ _id: company._id }, { $set: set }, { session });
          await recordAudit(
            db,
            context.actor,
            "project.outreach.interactionLogged",
            "projectInteractions",
            interaction._id,
            `${input.type.replaceAll("_", " ")} logged`,
            {
              projectId: req.params.id,
              projectCompanyId: company._id,
              taskId: task?._id || null,
            },
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      res
        .status(201)
        .json({ data: { ...interaction, taskId: task?._id || null } });
    },
  );

  router.post(
    "/projects/:id/companies/:companyId/support-activities",
    async (req, res) => {
      const context = await requireProject(req, res, db, true);
      if (!context) return;
      const input = supportSchema.parse(req.body);
      const company = await companyFor(db, req.params.id, req.params.companyId);
      if (!company)
        return res.status(404).json({ error: "Project company not found" });
      if (input.contactId) {
        const contact = await db.collection("projectContacts").findOne({
          _id: input.contactId,
          projectCompanyId: company._id,
          archived: { $ne: true },
        });
        if (!contact)
          return res
            .status(400)
            .json({ error: "Contact is not linked to this company" });
      }
      const now = new Date();
      const activity = {
        _id: idFor("support"),
        projectId: req.params.id,
        projectCompanyId: company._id,
        organisationId: company.organisationId,
        ownerId: company.ownerId || context.actor._id,
        ...input,
        createdAt: now,
        updatedAt: now,
        createdBy: context.actor._id,
        source: "MANUAL",
      };
      const set = {
        lastSupportAt: input.occurredAt,
        updatedAt: now,
        updatedBy: context.actor._id,
      };
      if (!["COMPLETED", "DECLINED", "INELIGIBLE"].includes(company.stage))
        set.stage = "ACTIVE_SUPPORT";
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          await db
            .collection("supportActivities")
            .insertOne(activity, { session });
          await db.collection("projectCompanies").updateOne(
            { _id: company._id },
            {
              $set: set,
              $inc: {
                supportActivityCount: 1,
                totalSupportMinutes: input.durationMinutes,
              },
            },
            { session },
          );
          await recordAudit(
            db,
            context.actor,
            "project.outreach.supportRecorded",
            "supportActivities",
            activity._id,
            "Project support activity recorded",
            {
              projectId: req.params.id,
              projectCompanyId: company._id,
              reportable: input.reportable,
              durationMinutes: input.durationMinutes,
            },
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      res.status(201).json({ data: activity });
    },
  );

  router.post("/projects/:id/company-imports/preview", async (req, res) => {
    const context = await requireProject(req, res, db, true);
    if (!context) return;
    const input = importPreviewSchema.parse(req.body);
    const rows = await matchImportRows(db, req.params.id, input.rows);
    const now = new Date();
    const job = {
      _id: idFor("outreach-import"),
      projectId: req.params.id,
      fileName: input.fileName,
      status: "PREVIEWED",
      rows,
      summary: summariseCompanyImport(rows),
      createdAt: now,
      updatedAt: now,
      createdBy: context.actor._id,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    };
    await db.collection("outreachImportJobs").insertOne(job);
    await recordAudit(
      db,
      context.actor,
      "project.outreach.importPreviewed",
      "outreachImportJobs",
      job._id,
      `${rows.length} company import rows previewed`,
      { projectId: req.params.id, summary: job.summary },
    );
    res.status(201).json({ data: job });
  });

  router.post(
    "/projects/:id/company-imports/:importId/actions/commit",
    async (req, res) => {
      const context = await requireProject(req, res, db, true);
      if (!context) return;
      let job = await db.collection("outreachImportJobs").findOne({
        _id: req.params.importId,
        projectId: req.params.id,
      });
      if (!job)
        return res
          .status(404)
          .json({ error: "Company import preview not found" });
      if (job.status === "COMMITTED") return res.json({ data: job });
      const claimed = await db
        .collection("outreachImportJobs")
        .findOneAndUpdate(
          { _id: job._id, status: "PREVIEWED" },
          {
            $set: {
              status: "COMMITTING",
              updatedAt: new Date(),
              updatedBy: context.actor._id,
            },
          },
          { returnDocument: "after" },
        );
      if (!claimed)
        return res
          .status(409)
          .json({ error: "This import is already being committed" });
      job = claimed;
      const createdRecordIds = [];
      let linked = 0;
      let skipped = job.rows.length;
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          createdRecordIds.length = 0;
          linked = 0;
          for (const row of job.rows.filter((item) =>
            ["NEW", "MATCHED"].includes(item.status),
          )) {
            let organisationId = row.organisationId;
            if (!organisationId) {
              const organisation = organisationFromRow(
                row,
                row.ownerId || context.actor._id,
                context.actor._id,
              );
              await db
                .collection("organisations")
                .insertOne(organisation, { session });
              organisationId = organisation._id;
              createdRecordIds.push(organisation._id);
            }
            const existing = await db.collection("projectCompanies").findOne(
              {
                projectId: req.params.id,
                organisationId,
                archived: { $ne: true },
              },
              { session },
            );
            if (existing) continue;
            const company = projectCompanyFromRow({
              projectId: req.params.id,
              organisationId,
              row,
              ownerId: row.ownerId || context.actor._id,
              actorId: context.actor._id,
              importId: job._id,
            });
            await db
              .collection("projectCompanies")
              .insertOne(company, { session });
            createdRecordIds.push(company._id);
            const contact = contactFromRow({
              projectId: req.params.id,
              projectCompanyId: company._id,
              organisationId,
              row,
              actorId: context.actor._id,
            });
            if (contact) {
              await db
                .collection("projectContacts")
                .insertOne(contact, { session });
              createdRecordIds.push(contact._id);
            }
            linked += 1;
          }
          skipped = job.rows.length - linked;
          await recordAudit(
            db,
            context.actor,
            "project.outreach.importCommitted",
            "outreachImportJobs",
            job._id,
            `${linked} companies linked to ${context.project.name}`,
            { projectId: req.params.id, linked, skipped },
            { session },
          );
          await db.collection("outreachImportJobs").updateOne(
            { _id: job._id },
            {
              $set: {
                status: "COMMITTED",
                summary: { ...job.summary, linked, skipped },
                createdRecordIds,
                committedAt: new Date(),
                committedBy: context.actor._id,
                updatedAt: new Date(),
              },
            },
            { session },
          );
        });
        job = await db
          .collection("outreachImportJobs")
          .findOne({ _id: job._id });
      } catch (error) {
        await db
          .collection("outreachImportJobs")
          .updateOne(
            { _id: job._id, status: "COMMITTING" },
            { $set: { status: "PREVIEWED", updatedAt: new Date() } },
          );
        throw error;
      } finally {
        await session.endSession();
      }
      res.json({ data: job });
    },
  );

  return router;
}
