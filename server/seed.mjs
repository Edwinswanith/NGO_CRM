import { connectDatabase, closeDatabase } from "./db.mjs";
import { seedCollections, seedTag } from "./seed-data.mjs";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { ensureOutreachIndexes } from "./outreach-indexes.mjs";

async function acquireSeedLease(db) {
  const owner = `seed-${randomUUID()}`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const expiresAt = new Date(Date.now() + 45_000);
    try {
      await db.collection("systemLocks").insertOne({
        _id: "seed-database",
        owner,
        expiresAt,
        createdAt: new Date(),
      });
      return owner;
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    const reclaimed = await db
      .collection("systemLocks")
      .findOneAndUpdate(
        { _id: "seed-database", expiresAt: { $lt: new Date() } },
        { $set: { owner, expiresAt, createdAt: new Date() } },
        { returnDocument: "after" },
      );
    if (reclaimed?.owner === owner) return owner;
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error("Timed out waiting for the database seed lease");
}

export async function seedDatabase(db) {
  const leaseOwner = await acquireSeedLease(db);
  try {
    const session = db.client.startSession();
    try {
      await session.withTransaction(async () => {
        for (const [name, documents] of Object.entries(seedCollections)) {
          const collection = db.collection(name);
          await collection.deleteMany({ seedTag }, { session });
          if (documents.length)
            await collection.insertMany(documents, {
              ordered: true,
              session,
            });
        }
      });
    } finally {
      await session.endSession();
    }

    await Promise.all([
      db.collection("users").createIndex({ email: 1 }, { unique: true }),
      db
        .collection("users")
        .createIndex({ externalOid: 1 }, { unique: true, sparse: true }),
      db.collection("organisations").createIndex({ name: 1 }),
      db
        .collection("organisations")
        .createIndex({ companyNumber: 1 }, { unique: true, sparse: true }),
      db.collection("projects").createIndex({ managerId: 1, health: 1 }),
      ensureOutreachIndexes(db),
      db.collection("tasks").createIndex({ ownerId: 1, status: 1, dueDate: 1 }),
      db.collection("events").createIndex({ projectId: 1, startDate: 1 }),
      db
        .collection("memberships")
        .createIndex({ organisationId: 1 }, { unique: true }),
      db.collection("evidence").createIndex({ outputId: 1, status: 1 }),
      db.collection("reports").createIndex({ ownerId: 1, status: 1 }),
      db
        .collection("taxonomies")
        .createIndex({ category: 1, value: 1 }, { unique: true }),
      db.collection("auditEvents").createIndex({ createdAt: -1 }),
      db
        .collection("assets")
        .createIndex({ pathname: 1 }, { unique: true, sparse: true }),
      db
        .collection("assets")
        .createIndex({ ownerType: 1, ownerId: 1, purpose: 1 }),
      db
        .collection("assetUploadTickets")
        .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db.collection("contractImports").createIndex({ updatedAt: -1, state: 1 }),
      db
        .collection("contractProcessingRuns")
        .createIndex({ importId: 1, startedAt: -1 }),
      db
        .collection("contractSourceManifests")
        .createIndex({ importId: 1 }, { unique: true }),
      db
        .collection("contractSourceUnits")
        .createIndex({ importId: 1, assetId: 1, sequence: 1 }),
      db
        .collection("extractionProposals")
        .createIndex({ importId: 1 }, { unique: true }),
      db
        .collection("contractProjectSpecs")
        .createIndex({ importId: 1, proposalVersion: 1 }, { unique: true }),
      db.collection("contracts").createIndex({ importId: 1 }, { unique: true }),
      db
        .collection("contracts")
        .createIndex({ projectId: 1 }, { unique: true }),
      db
        .collection("contractObligations")
        .createIndex({ projectId: 1, type: 1, status: 1 }),
      db
        .collection("projectPlanItems")
        .createIndex({ projectId: 1, startDate: 1, endDate: 1 }),
      db
        .collection("projectPlanBaselines")
        .createIndex({ projectId: 1, version: 1 }, { unique: true }),
      db
        .collection("eventCommitments")
        .createIndex({ projectId: 1, status: 1 }),
      db
        .collection("eventAttendanceSummaries")
        .createIndex({ eventId: 1 }, { unique: true }),
      db
        .collection("eventParticipants")
        .createIndex({ eventId: 1, createdAt: -1 }),
      db
        .collection("workbookDefinitions")
        .createIndex({ projectId: 1 }, { unique: true }),
      db
        .collection("financialSummaries")
        .createIndex({ projectId: 1, period: 1 }),
      db
        .collection("reportSnapshots")
        .createIndex({ reportId: 1 }, { unique: true }),
      db
        .collection("reportClaims")
        .createIndex({ reportId: 1, verificationStatus: 1 }),
      db
        .collection("reportClaims")
        .createIndex({ reportId: 1, factKey: 1 }, { unique: true }),
      db.collection("agentRuns").createIndex({ importId: 1, startedAt: -1 }),
      db
        .collection("agentRuns")
        .createIndex({ importId: 1, specialist: 1, startedAt: -1 }),
      db
        .collection("agentRuns")
        .createIndex({ idempotencyKey: 1 }, { unique: true, sparse: true }),
      db
        .collection("outboxEvents")
        .createIndex({ idempotencyKey: 1 }, { unique: true }),
      db
        .collection("deadLetterJobs")
        .createIndex({ idempotencyKey: 1 }, { unique: true }),
      db.collection("exportJobs").createIndex({ createdBy: 1, createdAt: -1 }),
    ]);

    return Object.fromEntries(
      Object.entries(seedCollections).map(([name, documents]) => [
        name,
        documents.length,
      ]),
    );
  } finally {
    await db
      .collection("systemLocks")
      .deleteOne({ _id: "seed-database", owner: leaseOwner });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const db = await connectDatabase();
  try {
    const counts = await seedDatabase(db);
    console.log(
      JSON.stringify(
        { seeded: true, database: db.databaseName, counts },
        null,
        2,
      ),
    );
  } finally {
    await closeDatabase();
  }
}
