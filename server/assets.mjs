import { createHash, randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import {
  del,
  get,
  head,
  issueSignedToken,
  presignUrl,
  put,
} from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { canAction } from "./catalog.mjs";
import {
  CONTRACT_UAT_UPLOAD_LIMIT_BYTES,
  contractAssetStore,
  contractUatEnabled,
  contractUatUploadsPerHour,
} from "./contract-runtime.mjs";
import {
  isLocalAsset,
  localAssetPath,
  localStoreEnabled,
  removeLocalAsset,
  saveLocalAsset,
} from "./local-store.mjs";
import {
  createR2Store,
  isR2Asset,
  r2Configured,
  r2ObjectKey,
} from "./r2-store.mjs";
import { actorFrom, recordAudit } from "./request-context.mjs";

const allowedMimeTypes = Object.freeze([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/jpeg",
  "image/png",
]);
const imageTypes = new Set(["image/jpeg", "image/png"]);
const purposeSchema = z.enum([
  "CONTRACT_SOURCE",
  "EVENT_PHOTO",
  "EVENT_ATTENDANCE",
  "EVENT_FEEDBACK",
]);
const extensionByMime = {
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    ".docx",
  ],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
    ".xlsx",
  ],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
};
const tokenSchema = z
  .object({
    purpose: purposeSchema,
    ownerType: z.enum(["contractImport", "event"]),
    ownerId: z.string().trim().min(2).max(160),
    fileName: z.string().trim().min(1).max(240),
    mimeType: z.enum(allowedMimeTypes),
    size: z
      .number()
      .int()
      .positive()
      .max(200 * 1024 * 1024),
    confidentiality: z
      .enum(["INTERNAL", "RESTRICTED", "PUBLIC"])
      .default("RESTRICTED"),
  })
  .strict()
  .superRefine((value, context) => {
    const contractSource = value.purpose === "CONTRACT_SOURCE";
    if (
      (contractSource && value.ownerType !== "contractImport") ||
      (!contractSource && value.ownerType !== "event")
    )
      context.addIssue({
        code: "custom",
        path: ["ownerType"],
        message: "The asset owner does not match its purpose",
      });
    if (
      !(extensionByMime[value.mimeType] || []).some((extension) =>
        value.fileName.toLowerCase().endsWith(extension),
      )
    )
      context.addIssue({
        code: "custom",
        path: ["fileName"],
        message: "The file extension does not match its declared type",
      });
  });
const completeSchema = z.object({
  ticketId: z.string().trim().min(2),
  pathname: z.string().trim().min(2),
});

function safeName(name) {
  const parts = name.split(".");
  const extension = parts.length > 1 ? `.${parts.pop().toLowerCase()}` : "";
  const base = parts
    .join(".")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 140);
  return `${base || "file"}${extension}`;
}

function logicalPath(input, assetId, context = {}) {
  const file = `${assetId}-${safeName(input.fileName)}`;
  if (input.purpose === "CONTRACT_SOURCE")
    return `contracts/${input.ownerId}/source/${file}`;
  if (input.purpose === "EVENT_PHOTO")
    return `contracts/${context.contractId || context.projectId || input.ownerId}/events/${input.ownerId}/photos/${file}`;
  if (input.purpose === "EVENT_ATTENDANCE")
    return `contracts/${context.contractId || context.projectId || input.ownerId}/events/${input.ownerId}/attendance/${file}`;
  if (input.purpose === "EVENT_FEEDBACK")
    return `contracts/${context.contractId || context.projectId || input.ownerId}/events/${input.ownerId}/feedback/${file}`;
  if (input.purpose === "REPORT_EXPORT")
    return `contracts/${context.contractId || context.projectId || input.ownerId}/reports/${input.ownerId}/${file}`;
  return `projects/${input.ownerId}/workbook/${file}`;
}

function canReadAsset(actor, asset) {
  if (actor.role === "platform_admin") return true;
  const permitted = {
    contractImport: ["programme_manager", "impact_officer"],
    contract: ["programme_manager", "impact_officer"],
    event: ["programme_manager", "impact_officer", "events_manager"],
    report: ["programme_manager", "impact_officer", "events_manager"],
    project: ["programme_manager", "impact_officer"],
  };
  return (permitted[asset.ownerType] || []).includes(actor.role);
}

function maxSize(input) {
  if (imageTypes.has(input.mimeType)) return 15 * 1024 * 1024;
  return 50 * 1024 * 1024;
}

async function streamToBuffer(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit)
      throw new Error("Uploaded file exceeds its validated size limit");
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function mimeMatches(detected, expected) {
  return detected?.mime === expected;
}

export class MalwareScanAdapter {
  async scan(asset) {
    if (!process.env.MALWARE_SCANNER_URL) {
      if (
        contractUatEnabled() &&
        process.env.ALLOW_UAT_SAMPLE_FILE_VALIDATION === "true"
      )
        return {
          status: "CLEAN",
          provider: "sample-contract-uat-validation",
        };
      if (
        process.env.NODE_ENV !== "production" &&
        process.env.ALLOW_BASIC_FILE_VALIDATION === "true"
      )
        return { status: "CLEAN", provider: "basic-uat-validation" };
      return { status: "PENDING", provider: "not-configured" };
    }
    try {
      const validUntil = Date.now() + 5 * 60 * 1000;
      let downloadUrl;
      if (isR2Asset(asset)) {
        downloadUrl = await createR2Store().issueDownload(asset.pathname, 300);
      } else {
        const signed = await issueSignedToken({
          pathname: asset.pathname,
          operations: ["get"],
          validUntil,
          token: process.env.BLOB_READ_WRITE_TOKEN,
        });
        const { presignedUrl } = await presignUrl(signed, {
          operation: "get",
          pathname: asset.pathname,
          validUntil,
          access: "private",
        });
        downloadUrl = presignedUrl;
      }
      const response = await fetch(process.env.MALWARE_SCANNER_URL, {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
        headers: {
          "content-type": "application/json",
          ...(process.env.MALWARE_SCANNER_TOKEN
            ? { authorization: `Bearer ${process.env.MALWARE_SCANNER_TOKEN}` }
            : {}),
        },
        body: JSON.stringify({
          assetId: asset._id,
          downloadUrl,
          downloadExpiresAt: new Date(validUntil),
          checksum: asset.checksum,
          mimeType: asset.mimeType,
          size: asset.size,
        }),
      });
      if (!response.ok)
        return { status: "PENDING", provider: "configured-scanner" };
      const result = await response.json();
      return {
        status:
          result.status === "CLEAN"
            ? "CLEAN"
            : result.status === "INFECTED"
              ? "INFECTED"
              : "PENDING",
        provider: result.provider || "configured-scanner",
        reference: result.reference || null,
      };
    } catch {
      return { status: "PENDING", provider: "configured-scanner" };
    }
  }
}

export function createAssetRouter(
  db,
  scanner = new MalwareScanAdapter(),
  { r2Store: configuredR2Store } = {},
) {
  const router = express.Router();
  let r2Store = configuredR2Store;
  const getR2Store = () => (r2Store ||= createR2Store());

  router.post("/assets/upload-token", async (req, res) => {
    const actor = await actorFrom(req, db);
    const input = tokenSchema.parse(req.body);
    if (
      !canAction(
        actor.role,
        input.purpose === "CONTRACT_SOURCE"
          ? "contract.upload"
          : "event.manageAttendance",
      )
    )
      return res
        .status(403)
        .json({ error: "Not permitted to upload this asset" });
    if (input.size > maxSize(input))
      return res
        .status(413)
        .json({ error: "The file exceeds the allowed size for this type" });
    const storageProvider = contractAssetStore();
    if (storageProvider === "r2" && !r2Configured())
      return res
        .status(503)
        .json({ error: "Cloudflare R2 storage is not configured" });
    if (storageProvider === "blob" && !process.env.BLOB_READ_WRITE_TOKEN)
      return res
        .status(503)
        .json({ error: "Private file storage is not configured" });

    const assetId = `asset-${randomUUID()}`;
    const ticketId = `upload-${randomUUID()}`;
    let context = {};
    if (input.ownerType === "event") {
      context =
        (await db
          .collection("events")
          .findOne(
            { _id: input.ownerId },
            { projection: { contractId: 1, projectId: 1 } },
          )) || {};
      if (!context.projectId)
        return res.status(404).json({ error: "Event record not found" });
    }
    const pathname =
      storageProvider === "r2"
        ? r2ObjectKey(logicalPath(input, assetId, context))
        : logicalPath(input, assetId, context);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    let uploadAuthorization;
    if (storageProvider === "r2") {
      uploadAuthorization = {
        uploadUrl: await getR2Store().issueUpload({
          pathname,
          mimeType: input.mimeType,
        }),
      };
    } else {
      uploadAuthorization = {
        token: await generateClientTokenFromReadWriteToken({
          pathname,
          token: process.env.BLOB_READ_WRITE_TOKEN,
          maximumSizeInBytes: maxSize(input),
          allowedContentTypes: [input.mimeType],
          validUntil: expiresAt.valueOf(),
          addRandomSuffix: false,
          allowOverwrite: false,
        }),
      };
    }
    await db.collection("assetUploadTickets").insertOne({
      _id: ticketId,
      assetId,
      pathname,
      ...input,
      createdAt: new Date(),
      expiresAt,
      createdBy: actor._id,
      status: "ISSUED",
      storageProvider,
    });
    res.status(201).json({
      data: {
        ticketId,
        assetId,
        pathname,
        storageProvider,
        expiresAt,
        ...uploadAuthorization,
      },
    });
  });

  router.post(
    "/assets/upload-uat-contract",
    express.raw({ type: allowedMimeTypes, limit: "4mb" }),
    async (req, res) => {
      if (
        !contractUatEnabled() ||
        contractAssetStore() !== "r2" ||
        !r2Configured()
      )
        return res
          .status(404)
          .json({ error: "Sample contract UAT upload is not enabled" });
      const actor = await actorFrom(req, db);
      if (!canAction(actor.role, "contract.upload"))
        return res
          .status(403)
          .json({ error: "Not permitted to upload this asset" });
      if (!Buffer.isBuffer(req.body) || !req.body.length)
        return res.status(400).json({ error: "The uploaded file is empty" });
      if (req.body.length > CONTRACT_UAT_UPLOAD_LIMIT_BYTES)
        return res.status(413).json({
          error: "Sample contract UAT files cannot exceed 4 MB",
        });

      const recentUploadCount = await db.collection("assets").countDocuments({
        uatSampleOnly: true,
        createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
      });
      if (recentUploadCount >= contractUatUploadsPerHour())
        return res.status(429).json({
          error:
            "The sample contract UAT upload limit has been reached. Try again later.",
        });

      const mimeType = String(req.headers["content-type"] || "").split(
        ";",
        1,
      )[0];
      const encodedName = String(req.headers["x-file-name"] || "");
      let fileName;
      try {
        fileName = decodeURIComponent(encodedName);
      } catch {
        return res.status(400).json({ error: "The file name is not valid" });
      }
      const input = tokenSchema.parse({
        purpose: "CONTRACT_SOURCE",
        ownerType: "contractImport",
        ownerId: String(req.headers["x-owner-id"] || ""),
        fileName,
        mimeType,
        size: req.body.length,
        confidentiality: String(
          req.headers["x-confidentiality"] || "RESTRICTED",
        ),
      });

      let buffer = req.body;
      const detected = await fileTypeFromBuffer(buffer);
      if (!mimeMatches(detected, input.mimeType))
        return res.status(400).json({
          error: "File contents do not match the declared file type",
        });
      if (imageTypes.has(input.mimeType))
        buffer = await sharp(buffer).rotate().toBuffer();

      const assetId = `asset-${randomUUID()}`;
      const pathname = r2ObjectKey(logicalPath(input, assetId));
      const now = new Date();
      const asset = {
        _id: assetId,
        name: input.fileName,
        pathname,
        storageProvider: "r2",
        checksum: createHash("sha256").update(buffer).digest("hex"),
        mimeType: input.mimeType,
        size: buffer.length,
        purpose: input.purpose,
        confidentiality: input.confidentiality,
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        linkedRecords: [{ type: input.ownerType, id: input.ownerId }],
        quarantineStatus: "QUARANTINED",
        evidenceStatus: "UNVERIFIED",
        publicationConsent: false,
        uatSampleOnly: true,
        retentionExpiresAt: new Date(now.valueOf() + 7 * 24 * 60 * 60 * 1000),
        createdAt: now,
        createdBy: actor._id,
        version: 1,
      };
      const store = getR2Store();
      try {
        await store.put(asset.pathname, buffer, asset.mimeType);
        const scan = await scanner.scan(asset);
        asset.quarantineStatus = scan.status;
        asset.scan = { ...scan, scannedAt: new Date() };
        await db.collection("assets").insertOne(asset);
      } catch (error) {
        await store.remove(asset.pathname).catch(() => {});
        throw error;
      }
      await recordAudit(
        db,
        actor,
        "asset.uat-sample-uploaded",
        "assets",
        asset._id,
        "Sample contract stored for temporary UAT",
        {
          purpose: asset.purpose,
          quarantineStatus: asset.quarantineStatus,
          validationProvider: asset.scan.provider,
          retentionExpiresAt: asset.retentionExpiresAt,
        },
      );
      return res.status(201).json({ data: asset });
    },
  );

  router.post(
    "/assets/upload-local",
    express.raw({ type: allowedMimeTypes, limit: "50mb" }),
    async (req, res) => {
      if (!localStoreEnabled() || process.env.NODE_ENV === "production")
        return res
          .status(404)
          .json({ error: "Local contract storage is not enabled" });
      const actor = await actorFrom(req, db);
      if (!canAction(actor.role, "contract.upload"))
        return res
          .status(403)
          .json({ error: "Not permitted to upload this asset" });
      if (!Buffer.isBuffer(req.body) || !req.body.length)
        return res.status(400).json({ error: "The uploaded file is empty" });

      const mimeType = String(req.headers["content-type"] || "").split(
        ";",
        1,
      )[0];
      const encodedName = String(req.headers["x-file-name"] || "");
      let fileName;
      try {
        fileName = decodeURIComponent(encodedName);
      } catch {
        return res.status(400).json({ error: "The file name is not valid" });
      }
      const input = tokenSchema.parse({
        purpose: "CONTRACT_SOURCE",
        ownerType: "contractImport",
        ownerId: String(req.headers["x-owner-id"] || ""),
        fileName,
        mimeType,
        size: req.body.length,
        confidentiality: String(
          req.headers["x-confidentiality"] || "RESTRICTED",
        ),
      });
      if (input.size > maxSize(input))
        return res
          .status(413)
          .json({ error: "The file exceeds the allowed size for this type" });

      let buffer = req.body;
      const detected = await fileTypeFromBuffer(buffer.subarray(0, 8192));
      if (!mimeMatches(detected, input.mimeType))
        return res
          .status(400)
          .json({ error: "File contents do not match the declared file type" });
      if (imageTypes.has(input.mimeType))
        buffer = await sharp(buffer).rotate().toBuffer();

      const assetId = `asset-${randomUUID()}`;
      const asset = {
        _id: assetId,
        name: input.fileName,
        pathname: `local/${assetId}/${safeName(input.fileName)}`,
        storageProvider: "local",
        checksum: createHash("sha256").update(buffer).digest("hex"),
        mimeType: input.mimeType,
        size: buffer.length,
        purpose: input.purpose,
        confidentiality: input.confidentiality,
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        linkedRecords: [{ type: input.ownerType, id: input.ownerId }],
        quarantineStatus: "CLEAN",
        evidenceStatus: "UNVERIFIED",
        publicationConsent: false,
        scan: {
          status: "CLEAN",
          provider: "local-basic-validation",
          scannedAt: new Date(),
        },
        createdAt: new Date(),
        createdBy: actor._id,
        version: 1,
      };
      try {
        await saveLocalAsset(asset, buffer);
        await db.collection("assets").insertOne(asset);
      } catch (error) {
        await removeLocalAsset(asset).catch(() => {});
        throw error;
      }
      await recordAudit(
        db,
        actor,
        "asset.uploaded",
        "assets",
        asset._id,
        "Contract source stored in the local development asset store",
        { purpose: asset.purpose, quarantineStatus: asset.quarantineStatus },
      );
      return res.status(201).json({ data: asset });
    },
  );

  router.post("/assets/upload-complete", async (req, res) => {
    const actor = await actorFrom(req, db);
    const input = completeSchema.parse(req.body);
    const ticket = await db.collection("assetUploadTickets").findOne({
      _id: input.ticketId,
      createdBy: actor._id,
      status: "ISSUED",
      expiresAt: { $gt: new Date() },
    });
    if (!ticket)
      return res
        .status(404)
        .json({ error: "Upload ticket is missing or expired" });
    if (ticket.pathname !== input.pathname)
      return res
        .status(400)
        .json({ error: "Uploaded pathname does not match the issued token" });
    const r2 = ticket.storageProvider === "r2";
    const metadata = r2
      ? await getR2Store().head(ticket.pathname)
      : await head(ticket.pathname, {
          token: process.env.BLOB_READ_WRITE_TOKEN,
        });
    if (metadata.size > maxSize(ticket)) {
      if (r2) await getR2Store().remove(ticket.pathname);
      return res
        .status(413)
        .json({ error: "Uploaded file exceeds its allowed size" });
    }
    if (
      r2 &&
      metadata.mimeType &&
      metadata.mimeType !== "application/octet-stream" &&
      metadata.mimeType !== ticket.mimeType
    ) {
      await getR2Store().remove(ticket.pathname);
      return res.status(400).json({
        error: "Stored content type does not match the upload ticket",
      });
    }
    let buffer;
    if (r2) {
      buffer = await getR2Store().read(ticket.pathname, maxSize(ticket));
    } else {
      const remote = await get(ticket.pathname, {
        access: "private",
        token: process.env.BLOB_READ_WRITE_TOKEN,
        useCache: false,
      });
      if (!remote || remote.statusCode !== 200)
        return res
          .status(409)
          .json({ error: "Uploaded file could not be validated" });
      buffer = await streamToBuffer(remote.stream, maxSize(ticket));
    }
    const detected = await fileTypeFromBuffer(buffer.subarray(0, 8192));
    if (!mimeMatches(detected, ticket.mimeType)) {
      if (r2) await getR2Store().remove(ticket.pathname);
      else
        await del(ticket.pathname, {
          token: process.env.BLOB_READ_WRITE_TOKEN,
        });
      return res
        .status(400)
        .json({ error: "File contents do not match the declared file type" });
    }
    if (imageTypes.has(ticket.mimeType)) {
      buffer = await sharp(buffer).rotate().toBuffer();
      if (r2) await getR2Store().put(ticket.pathname, buffer, ticket.mimeType);
      else
        await put(ticket.pathname, buffer, {
          access: "private",
          token: process.env.BLOB_READ_WRITE_TOKEN,
          contentType: ticket.mimeType,
          allowOverwrite: true,
        });
    }
    const asset = {
      _id: ticket.assetId,
      name: ticket.fileName,
      pathname: ticket.pathname,
      storageProvider: ticket.storageProvider || "blob",
      checksum: createHash("sha256").update(buffer).digest("hex"),
      mimeType: ticket.mimeType,
      size: buffer.length,
      purpose: ticket.purpose,
      confidentiality: ticket.confidentiality,
      ownerType: ticket.ownerType,
      ownerId: ticket.ownerId,
      linkedRecords: [{ type: ticket.ownerType, id: ticket.ownerId }],
      quarantineStatus: "QUARANTINED",
      evidenceStatus: "UNVERIFIED",
      publicationConsent: false,
      createdAt: new Date(),
      createdBy: actor._id,
      version: 1,
    };
    const scan = await scanner.scan(asset);
    asset.quarantineStatus = scan.status;
    asset.scan = { ...scan, scannedAt: new Date() };
    await Promise.all([
      db.collection("assets").insertOne(asset),
      db
        .collection("assetUploadTickets")
        .updateOne(
          { _id: ticket._id },
          { $set: { status: "COMPLETED", completedAt: new Date() } },
        ),
      recordAudit(
        db,
        actor,
        "asset.uploaded",
        "assets",
        asset._id,
        "Private asset uploaded and validated",
        { purpose: asset.purpose, quarantineStatus: asset.quarantineStatus },
      ),
    ]);
    res.status(201).json({ data: asset });
  });

  router.get("/assets/:id", async (req, res) => {
    const actor = await actorFrom(req, db);
    const asset = await db
      .collection("assets")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!asset) return res.status(404).json({ error: "Asset not found" });
    if (!canReadAsset(actor, asset))
      return res
        .status(403)
        .json({ error: "Not permitted to access this restricted asset" });
    res.json({ data: asset });
  });

  router.post("/assets/:id/actions/verify", async (req, res) => {
    const actor = await actorFrom(req, db);
    if (!canAction(actor.role, "asset.verify"))
      return res.status(403).json({ error: "Not permitted to verify assets" });
    const input = z
      .object({
        publicationConsent: z.boolean().default(false),
        note: z.string().trim().max(1000).optional(),
      })
      .parse(req.body);
    const asset = await db.collection("assets").findOneAndUpdate(
      {
        _id: req.params.id,
        quarantineStatus: "CLEAN",
        archived: { $ne: true },
      },
      {
        $set: {
          evidenceStatus: "VERIFIED",
          publicationConsent: input.publicationConsent,
          verificationNote: input.note || null,
          verifiedAt: new Date(),
          verifiedBy: actor._id,
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!asset)
      return res
        .status(409)
        .json({ error: "Only clean, active assets can be verified" });
    res.json({ data: asset });
  });

  router.post("/assets/:id/actions/rescan", async (req, res) => {
    const actor = await actorFrom(req, db);
    const asset = await db.collection("assets").findOne({
      _id: req.params.id,
      quarantineStatus: { $in: ["QUARANTINED", "PENDING"] },
      archived: { $ne: true },
    });
    if (!asset)
      return res
        .status(409)
        .json({ error: "Only pending, active assets can be rescanned" });
    const permission =
      asset.purpose === "CONTRACT_SOURCE" ? "contract.upload" : "asset.verify";
    if (!canAction(actor.role, permission))
      return res.status(403).json({ error: "Not permitted to rescan assets" });
    const scan = await scanner.scan(asset);
    const result = await db.collection("assets").findOneAndUpdate(
      { _id: asset._id, version: asset.version },
      {
        $set: {
          quarantineStatus: scan.status,
          scan: { ...scan, scannedAt: new Date() },
          updatedAt: new Date(),
          updatedBy: actor._id,
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!result)
      return res.status(409).json({ error: "Asset changed; reload and retry" });
    await recordAudit(
      db,
      actor,
      "asset.malware.rescanned",
      "assets",
      asset._id,
      "Private asset malware scan retried",
      { quarantineStatus: result.quarantineStatus, provider: scan.provider },
    );
    res.json({ data: result });
  });

  router.get("/assets/:id/download", async (req, res) => {
    const actor = await actorFrom(req, db);
    const asset = await db
      .collection("assets")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!asset) return res.status(404).json({ error: "Asset not found" });
    if (!canReadAsset(actor, asset))
      return res
        .status(403)
        .json({ error: "Not permitted to download this restricted asset" });
    if (isLocalAsset(asset)) {
      res.type(asset.mimeType);
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${safeName(asset.name).replaceAll('"', "")}"`,
      );
      return res.sendFile(localAssetPath(asset));
    }
    const validUntil = Date.now() + 5 * 60 * 1000;
    let downloadUrl;
    if (isR2Asset(asset)) {
      downloadUrl = await getR2Store().issueDownload(asset.pathname, 300);
    } else {
      const signed = await issueSignedToken({
        pathname: asset.pathname,
        operations: ["get"],
        validUntil,
        token: process.env.BLOB_READ_WRITE_TOKEN,
      });
      const { presignedUrl } = await presignUrl(signed, {
        operation: "get",
        pathname: asset.pathname,
        validUntil,
        access: "private",
      });
      downloadUrl = presignedUrl;
    }
    await recordAudit(
      db,
      actor,
      "asset.download.authorized",
      "assets",
      asset._id,
      "Short-lived private download authorized",
      { expiresAt: new Date(validUntil) },
    );
    res.json({ data: { url: downloadUrl, expiresAt: new Date(validUntil) } });
  });

  router.delete("/assets/:id", async (req, res) => {
    const actor = await actorFrom(req, db);
    const asset = await db
      .collection("assets")
      .findOne({ _id: req.params.id, archived: { $ne: true } });
    if (!asset) return res.status(404).json({ error: "Asset not found" });
    if (actor.role !== "platform_admin" && asset.createdBy !== actor._id)
      return res
        .status(403)
        .json({ error: "Not permitted to delete this asset" });
    const approvedContract = await db
      .collection("contracts")
      .findOne({ assetIds: asset._id, status: "ACTIVE" });
    if (approvedContract)
      return res.status(409).json({
        error:
          "An active contract uses this asset; apply retention controls instead",
      });
    if (isLocalAsset(asset)) await removeLocalAsset(asset);
    else if (isR2Asset(asset)) await getR2Store().remove(asset.pathname);
    else
      await del(asset.pathname, { token: process.env.BLOB_READ_WRITE_TOKEN });
    const result = await db.collection("assets").findOneAndUpdate(
      { _id: asset._id },
      {
        $set: {
          archived: true,
          archivedAt: new Date(),
          archivedBy: actor._id,
        },
      },
      { returnDocument: "after" },
    );
    res.json({ data: result });
  });

  return router;
}
