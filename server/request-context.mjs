import { randomUUID } from "node:crypto";
import { resolveActor } from "./auth.mjs";

export async function actorFrom(req, db) {
  return resolveActor(req, db);
}

export async function recordAudit(
  db,
  actor,
  action,
  resource,
  resourceId,
  summary,
  details = {},
  options = {},
) {
  const collection = db.collection("auditEvents");
  await collection.insertOne(
    {
      _id: `audit-${randomUUID()}`,
      actorId: actor?._id ?? "system",
      action,
      resource,
      resourceId,
      summary,
      details,
      createdAt: new Date(),
    },
    options.session ? { session: options.session } : undefined,
  );
}
