import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const applicationPrefix = "connected-growth-platform";
let configuredClient;

function required(value, name) {
  if (!value) throw new Error(`Cloudflare R2 is missing ${name}`);
  return value;
}

export function r2Configured() {
  return Boolean(
    process.env.R2_ENDPOINT &&
    process.env.R2_BUCKET &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY,
  );
}

export function r2ObjectKey(pathname) {
  const candidate = String(pathname || "")
    .trim()
    .replace(/^\/+/, "");
  const segments = candidate.split("/");
  if (
    !candidate ||
    candidate.includes("\\") ||
    segments.some((segment) => !segment || segment === "." || segment === "..")
  )
    throw new Error("A valid R2 object path is required");
  return candidate === applicationPrefix ||
    candidate.startsWith(`${applicationPrefix}/`)
    ? candidate
    : `${applicationPrefix}/${candidate}`;
}

function defaultClient() {
  if (configuredClient) return configuredClient;
  configuredClient = new S3Client({
    endpoint: required(process.env.R2_ENDPOINT, "R2_ENDPOINT"),
    region: "auto",
    forcePathStyle: true,
    credentials: {
      accessKeyId: required(process.env.R2_ACCESS_KEY_ID, "R2_ACCESS_KEY_ID"),
      secretAccessKey: required(
        process.env.R2_SECRET_ACCESS_KEY,
        "R2_SECRET_ACCESS_KEY",
      ),
    },
  });
  return configuredClient;
}

async function bodyToBuffer(body, limit) {
  if (!body) throw new Error("Cloudflare R2 returned an empty object body");
  if (typeof body.transformToByteArray === "function") {
    const bytes = await body.transformToByteArray();
    if (bytes.length > limit)
      throw new Error("Cloudflare R2 object exceeds the read limit");
    return Buffer.from(bytes);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of body) {
    const buffer = Buffer.from(chunk);
    length += buffer.length;
    if (length > limit)
      throw new Error("Cloudflare R2 object exceeds the read limit");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export function createR2Store(options = {}) {
  const bucket = required(options.bucket || process.env.R2_BUCKET, "R2_BUCKET");
  const client = options.client || defaultClient();
  const sign = options.sign || getSignedUrl;

  return Object.freeze({
    async issueUpload({ pathname, mimeType }, expiresIn = 15 * 60) {
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: r2ObjectKey(pathname),
        ContentType: mimeType,
      });
      return sign(client, command, { expiresIn });
    },

    async issueDownload(pathname, expiresIn = 5 * 60) {
      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: r2ObjectKey(pathname),
      });
      return sign(client, command, { expiresIn });
    },

    async head(pathname) {
      const result = await client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: r2ObjectKey(pathname),
        }),
      );
      return {
        size: Number(result.ContentLength || 0),
        mimeType: result.ContentType || "application/octet-stream",
      };
    },

    async read(pathname, limit = 50 * 1024 * 1024) {
      const result = await client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: r2ObjectKey(pathname),
        }),
      );
      return bodyToBuffer(result.Body, limit);
    },

    async put(pathname, body, mimeType) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: r2ObjectKey(pathname),
          Body: body,
          ContentType: mimeType,
        }),
      );
    },

    async remove(pathname) {
      await client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: r2ObjectKey(pathname),
        }),
      );
    },
  });
}

export function isR2Asset(asset) {
  return asset?.storageProvider === "r2";
}
