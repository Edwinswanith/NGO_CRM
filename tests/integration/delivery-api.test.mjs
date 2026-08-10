import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import request from "supertest";
import { connectDatabase, closeDatabase } from "../../server/db.mjs";
import { createApplication } from "../../server/app.mjs";
import { seedDatabase } from "../../server/seed.mjs";

let db;
let app;
const projectId = `project-delivery-api-${Date.now()}`;
const eventId = `event-delivery-api-${Date.now()}`;
const as = (userId) => ({ "x-user-id": userId });

before(async () => {
  process.env.ENABLE_CONTRACT_AGENT = "true";
  db = await connectDatabase();
  await seedDatabase(db);
  await db.collection("projects").insertOne({
    _id: projectId,
    name: "Delivery API project",
    type: "Programme delivery",
    managerId: "usr-maya",
    health: "On track",
    planHealth: "On track",
    status: "In progress",
    priority: "High",
    progress: 0,
    version: 1,
    createdAt: new Date(),
  });
  app = createApplication(db);
});

after(async () => {
  for (const collection of [
    "projects",
    "projectPlanItems",
    "projectPlanBaselines",
    "eventCommitments",
    "events",
    "eventAttendanceSummaries",
    "eventParticipants",
    "financialSummaries",
    "assets",
    "outboxEvents",
    "auditEvents",
  ]) {
    await db.collection(collection).deleteMany({
      $or: [
        { _id: { $in: [projectId, eventId] } },
        { projectId },
        { resourceId: projectId },
      ],
      seedTag: { $exists: false },
    });
  }
  delete process.env.ENABLE_CONTRACT_AGENT;
  await closeDatabase();
});

describe("delivery intelligence API", { concurrency: false }, () => {
  test("creates, previews, applies and baselines a dependency-safe plan", async () => {
    const first = await request(app)
      .post(`/api/projects/${projectId}/plan-items`)
      .set(as("usr-maya"))
      .send({
        name: "Mobilisation",
        kind: "Deliverable",
        workstream: "Delivery",
        ownerId: "usr-maya",
        startDate: "2026-09-01",
        endDate: "2026-09-05",
        status: "Planned",
        progress: 0,
        dependencyIds: [],
        reportable: true,
        weight: 1,
      })
      .expect(201);
    const second = await request(app)
      .post(`/api/projects/${projectId}/plan-items`)
      .set(as("usr-maya"))
      .send({
        name: "Delivery sprint",
        kind: "Deliverable",
        workstream: "Delivery",
        ownerId: "usr-maya",
        startDate: "2026-09-06",
        endDate: "2026-09-12",
        status: "Planned",
        progress: 0,
        dependencyIds: [first.body.data._id],
        reportable: true,
        weight: 1,
      })
      .expect(201);
    const preview = await request(app)
      .post(`/api/projects/${projectId}/plan/actions/reschedule-preview`)
      .set(as("usr-maya"))
      .send({
        itemId: first.body.data._id,
        startDate: "2026-09-03",
        endDate: "2026-09-07",
        shiftDependants: true,
      })
      .expect(200);
    assert.equal(preview.body.data.changes.length, 2);
    await request(app)
      .post(`/api/projects/${projectId}/plan/actions/apply-reschedule`)
      .set(as("usr-maya"))
      .send({ preview: preview.body.data })
      .expect((response) =>
        assert.equal(response.status, 200, JSON.stringify(response.body)),
      );
    const moved = await db
      .collection("projectPlanItems")
      .findOne({ _id: second.body.data._id });
    assert.equal(
      new Date(moved.startDate).toISOString().slice(0, 10),
      "2026-09-08",
    );
    await request(app)
      .post(`/api/projects/${projectId}/plan/actions/baseline`)
      .set(as("usr-maya"))
      .send({ note: "Approved mobilisation baseline" })
      .expect(201);
  });

  test("gates event completion on aggregate attendance and verified evidence", async () => {
    const commitment = await request(app)
      .post(`/api/projects/${projectId}/event-commitments`)
      .set(as("usr-maya"))
      .send({ name: "Founder events", targetCount: 10, participantTarget: 200 })
      .expect(201);
    await db.collection("events").insertOne({
      _id: eventId,
      projectId,
      commitmentId: commitment.body.data._id,
      name: "Founder forum",
      type: "Contract event",
      ownerId: "usr-aisha",
      status: "DELIVERED",
      startDate: new Date("2026-09-15"),
      venue: "Birmingham",
      capacity: 80,
      evidenceRequirements: ["EVENT_PHOTO"],
      version: 1,
      createdAt: new Date(),
    });
    await request(app)
      .put(`/api/events/${eventId}/attendance-summary`)
      .set(as("usr-aisha"))
      .send({
        registrations: 62,
        attended: 51,
        noShows: 11,
        organisationsRepresented: 39,
        expectedVersion: 0,
      })
      .expect(200);
    await request(app)
      .post(`/api/events/${eventId}/actions/complete`)
      .set(as("usr-aisha"))
      .send({})
      .expect(409);
    const assetId = `asset-${eventId}`;
    await db.collection("assets").insertOne({
      _id: assetId,
      ownerType: "event",
      ownerId: eventId,
      purpose: "EVENT_PHOTO",
      evidenceStatus: "VERIFIED",
      quarantineStatus: "CLEAN",
      publicationConsent: false,
      version: 1,
      createdAt: new Date(),
    });
    await request(app)
      .post(`/api/events/${eventId}/actions/complete`)
      .set(as("usr-aisha"))
      .send({})
      .expect(200);
    const completed = await db.collection("events").findOne({ _id: eventId });
    assert.equal(completed.status, "VERIFIED_COMPLETE");
    const updatedCommitment = await db
      .collection("eventCommitments")
      .findOne({ _id: commitment.body.data._id });
    assert.equal(updatedCommitment.deliveredCount, 1);
  });

  test("creates explicit events from commitments and keeps Gantt dates synchronized", async () => {
    const commitment = await request(app)
      .post(`/api/projects/${projectId}/event-commitments`)
      .set(as("usr-maya"))
      .send({ name: "Investor clinics", targetCount: 2, participantTarget: 40 })
      .expect(201);
    const scheduled = await request(app)
      .post(
        `/api/projects/${projectId}/event-commitments/${commitment.body.data._id}/events`,
      )
      .set(as("usr-aisha"))
      .send({
        name: "Investor readiness clinic",
        ownerId: "usr-aisha",
        startDate: "2026-10-06",
        endDate: "2026-10-06",
        venue: "Coventry",
        capacity: 30,
      })
      .expect(201);

    assert.equal(scheduled.body.data.status, "PLANNING");
    assert.equal(
      scheduled.body.planItem.linkedRecordId,
      scheduled.body.data._id,
    );
    const updatedCommitment = await db
      .collection("eventCommitments")
      .findOne({ _id: commitment.body.data._id });
    assert.equal(updatedCommitment.scheduledCount, 1);

    const updatedEvent = await request(app)
      .patch(`/api/events/${scheduled.body.data._id}`)
      .set(as("usr-aisha"))
      .send({
        startDate: "2026-10-08",
        endDate: "2026-10-08",
        expectedVersion: scheduled.body.data.version,
      })
      .expect(200);
    assert.equal(
      new Date(updatedEvent.body.data.startDate).toISOString().slice(0, 10),
      "2026-10-08",
    );
    await request(app)
      .patch(`/api/events/${scheduled.body.data._id}`)
      .set(as("usr-aisha"))
      .send({
        status: "DELIVERED",
        expectedVersion: updatedEvent.body.data.version,
      })
      .expect(409);
    const scheduledStatus = await request(app)
      .patch(`/api/events/${scheduled.body.data._id}`)
      .set(as("usr-aisha"))
      .send({
        status: "SCHEDULED",
        expectedVersion: updatedEvent.body.data.version,
      })
      .expect(200);
    await request(app)
      .patch(`/api/events/${scheduled.body.data._id}`)
      .set(as("usr-aisha"))
      .send({
        status: "DELIVERED",
        expectedVersion: scheduledStatus.body.data.version,
      })
      .expect(200);
    const linkedPlanItem = await db.collection("projectPlanItems").findOne({
      linkedRecordType: "event",
      linkedRecordId: scheduled.body.data._id,
    });
    assert.equal(
      new Date(linkedPlanItem.startDate).toISOString().slice(0, 10),
      "2026-10-08",
    );
    const upstream = await db
      .collection("projectPlanItems")
      .findOne({ projectId, name: "Delivery sprint" });
    await request(app)
      .patch(`/api/projects/${projectId}/plan-items/${linkedPlanItem._id}`)
      .set(as("usr-maya"))
      .send({
        name: linkedPlanItem.name,
        kind: linkedPlanItem.kind,
        workstream: linkedPlanItem.workstream,
        ownerId: linkedPlanItem.ownerId,
        startDate: linkedPlanItem.startDate,
        endDate: linkedPlanItem.endDate,
        status: linkedPlanItem.status,
        progress: linkedPlanItem.progress,
        dependencyIds: [upstream._id],
        reportable: true,
        weight: 1,
        obligationId: linkedPlanItem.obligationId || null,
        linkedRecordType: "event",
        linkedRecordId: scheduled.body.data._id,
        dateBasis: linkedPlanItem.dateBasis,
        expectedVersion: linkedPlanItem.version,
      })
      .expect(200);
    const dependentPreview = await request(app)
      .post(`/api/projects/${projectId}/plan/actions/reschedule-preview`)
      .set(as("usr-maya"))
      .send({
        itemId: upstream._id,
        startDate: "2026-09-10",
        endDate: "2026-09-16",
        shiftDependants: true,
      })
      .expect(200);
    assert.ok(
      dependentPreview.body.data.changes.some(
        (change) => change.id === linkedPlanItem._id,
      ),
    );
    await request(app)
      .post(`/api/projects/${projectId}/plan/actions/apply-reschedule`)
      .set(as("usr-maya"))
      .send({ preview: dependentPreview.body.data })
      .expect((response) =>
        assert.equal(response.status, 200, JSON.stringify(response.body)),
      );
    const dependentEvent = await db
      .collection("events")
      .findOne({ _id: scheduled.body.data._id });
    assert.equal(
      new Date(dependentEvent.startDate).toISOString().slice(0, 10),
      "2026-10-10",
    );
  });

  test("enforces typed workbook edits and named finance approval", async () => {
    const financeId = `finance-${projectId}`;
    await db.collection("financialSummaries").insertOne({
      _id: financeId,
      projectId,
      period: "Q2 2026",
      budget: 50000,
      actual: null,
      forecast: null,
      status: "Pending approval",
      version: 1,
      createdAt: new Date(),
    });
    await request(app)
      .patch(`/api/projects/${projectId}/workbook/cells`)
      .set(as("usr-maya"))
      .send({
        recordType: "financialSummary",
        recordId: financeId,
        fieldKey: "actual",
        value: 22000,
        expectedVersion: 1,
      })
      .expect(403);
    await request(app)
      .patch(`/api/projects/${projectId}/workbook/cells`)
      .set(as("usr-hannah"))
      .send({
        recordType: "financialSummary",
        recordId: financeId,
        fieldKey: "actual",
        value: "not a number",
        expectedVersion: 1,
      })
      .expect(400);
    await request(app)
      .patch(`/api/projects/${projectId}/workbook/cells`)
      .set(as("usr-hannah"))
      .send({
        recordType: "financialSummary",
        recordId: financeId,
        fieldKey: "actual",
        value: 22000,
        expectedVersion: 1,
      })
      .expect(200);
    const approved = await request(app)
      .patch(`/api/projects/${projectId}/workbook/cells`)
      .set(as("usr-hannah"))
      .send({
        recordType: "financialSummary",
        recordId: financeId,
        fieldKey: "status",
        value: "Approved",
        expectedVersion: 2,
      })
      .expect(200);
    assert.equal(approved.body.data.approvedBy, "usr-hannah");
    assert.ok(approved.body.data.approvedAt);
  });
});
