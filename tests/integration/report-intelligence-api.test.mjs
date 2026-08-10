import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import request from "supertest";
import { connectDatabase, closeDatabase } from "../../server/db.mjs";
import { createApplication } from "../../server/app.mjs";
import { seedDatabase } from "../../server/seed.mjs";

let db;
let app;
const projectId = `project-report-api-${Date.now()}`;
const eventId = `event-report-api-${Date.now()}`;
const publishableAssetId = `asset-report-publishable-${Date.now()}`;
const privateAssetId = `asset-report-private-${Date.now()}`;
const ids = new Set([projectId, eventId, publishableAssetId, privateAssetId]);
const as = (userId) => ({ "x-user-id": userId });

before(async () => {
  process.env.ENABLE_CONTRACT_AGENT = "true";
  process.env.ENABLE_REPORT_AI = "false";
  db = await connectDatabase();
  await seedDatabase(db);
  await db.collection("projects").insertOne({
    _id: projectId,
    name: "Evidence-backed project",
    managerId: "usr-maya",
    progress: 55,
    status: "In progress",
    health: "On track",
    priority: "High",
    version: 1,
    createdAt: new Date(),
  });
  await db.collection("events").insertOne({
    _id: eventId,
    projectId,
    name: "Evidence event",
    startDate: new Date("2026-07-12"),
    status: "VERIFIED_COMPLETE",
    version: 1,
  });
  await db.collection("assets").insertMany([
    {
      _id: publishableAssetId,
      ownerType: "event",
      ownerId: eventId,
      purpose: "EVENT_PHOTO",
      name: "Consented event photo.jpg",
      mimeType: "image/jpeg",
      quarantineStatus: "CLEAN",
      evidenceStatus: "VERIFIED",
      publicationConsent: true,
      checksum: "publishable-checksum",
      version: 1,
    },
    {
      _id: privateAssetId,
      ownerType: "event",
      ownerId: eventId,
      purpose: "EVENT_PHOTO",
      name: "Internal-only photo.jpg",
      mimeType: "image/jpeg",
      quarantineStatus: "CLEAN",
      evidenceStatus: "VERIFIED",
      publicationConsent: false,
      checksum: "private-checksum",
      version: 1,
    },
  ]);
  app = createApplication(db);
});

after(async () => {
  for (const collection of [
    "projects",
    "events",
    "assets",
    "reports",
    "reportSnapshots",
    "reportClaims",
    "auditEvents",
  ]) {
    await db.collection(collection).deleteMany({
      $or: [
        { _id: { $in: [...ids] } },
        { projectId },
        { reportId: { $in: [...ids] } },
        { resourceId: { $in: [...ids] } },
      ],
      seedTag: { $exists: false },
    });
  }
  delete process.env.ENABLE_CONTRACT_AGENT;
  delete process.env.ENABLE_REPORT_AI;
  await closeDatabase();
});

describe("evidence-backed report API", { concurrency: false }, () => {
  test("snapshots facts and requires three distinct workflow actors", async () => {
    const created = await request(app)
      .post("/api/reports")
      .set(as("usr-aisha"))
      .send({
        evidenceBacked: true,
        projectId,
        name: "Quarterly delivery report",
        type: "Funder",
        reportingPeriod: "Q2 2026",
        audience: "Named funder contact",
        asOf: "2026-08-03",
      })
      .expect(201);
    const reportId = created.body.data._id;
    ids.add(reportId);
    const selectable = await request(app)
      .get(`/api/projects/${projectId}/report-assets`)
      .set(as("usr-aisha"))
      .expect(200);
    assert.deepEqual(
      selectable.body.data.map((asset) => asset._id),
      [publishableAssetId],
    );
    await request(app)
      .patch(`/api/reports/${reportId}/sources`)
      .set(as("usr-aisha"))
      .send({
        selectedAssetIds: [privateAssetId],
        expectedVersion: 1,
      })
      .expect(400);
    const selected = await request(app)
      .patch(`/api/reports/${reportId}/sources`)
      .set(as("usr-aisha"))
      .send({
        selectedAssetIds: [publishableAssetId],
        expectedVersion: 1,
      })
      .expect(200);
    assert.deepEqual(selected.body.data.selectedAssetIds, [publishableAssetId]);
    const snapped = await request(app)
      .post(`/api/reports/${reportId}/actions/snapshot`)
      .set(as("usr-aisha"))
      .send({})
      .expect(200);
    assert.equal(snapped.body.data.status, "SOURCES");
    assert.ok(snapped.body.data.snapshotId);

    await db
      .collection("projects")
      .updateOne(
        { _id: projectId },
        { $set: { progress: 99 }, $inc: { version: 1 } },
      );
    const generated = await request(app)
      .post(`/api/reports/${reportId}/actions/generate`)
      .set(as("usr-aisha"))
      .send({})
      .expect(200);
    assert.equal(generated.body.data.status, "DRAFT");
    const snapshot = await db
      .collection("reportSnapshots")
      .findOne({ _id: snapped.body.data.snapshotId });
    assert.deepEqual(
      snapshot.selectedAssets.map((asset) => asset.assetId),
      [publishableAssetId],
    );
    assert.equal(
      snapshot.facts.find((fact) => fact.key === "project.progress").value,
      55,
    );

    await request(app)
      .post(`/api/reports/${reportId}/actions/verify-facts`)
      .set(as("usr-aisha"))
      .send({})
      .expect(403);
    await request(app)
      .post(`/api/reports/${reportId}/actions/verify-facts`)
      .set(as("usr-hannah"))
      .send({})
      .expect(200);
    const approved = await request(app)
      .post(`/api/reports/${reportId}/actions/approve`)
      .set(as("usr-maya"))
      .send({})
      .expect(200);
    assert.equal(approved.body.data.status, "APPROVED");
    const claims = await request(app)
      .get(`/api/reports/${reportId}/claims`)
      .set(as("usr-hannah"))
      .expect(200);
    assert.ok(claims.body.data.length > 0);
    assert.ok(
      claims.body.data.every((claim) => claim.sourceRecordIds.length > 0),
    );

    const nextVersion = await request(app)
      .post(`/api/reports/${reportId}/actions/new-version`)
      .set(as("usr-aisha"))
      .send({ asOf: "2026-09-30" })
      .expect(201);
    ids.add(nextVersion.body.data._id);
    assert.equal(nextVersion.body.data.previousReportId, reportId);
    assert.equal(nextVersion.body.data.status, "SETUP");
    assert.notEqual(nextVersion.body.data._id, reportId);

    const immutableSnapshot = await db
      .collection("reportSnapshots")
      .findOne({ _id: snapped.body.data.snapshotId });
    assert.equal(
      immutableSnapshot.facts.find((fact) => fact.key === "project.progress")
        .value,
      55,
    );
  });

  test("rejects invalid report dates before creating records", async () => {
    await request(app)
      .post("/api/reports")
      .set(as("usr-aisha"))
      .send({
        evidenceBacked: true,
        projectId,
        name: "Invalid date report",
        type: "Funder",
        reportingPeriod: "Q3 2026",
        audience: "Funder",
        asOf: "not-a-date",
      })
      .expect(400);
  });
});
