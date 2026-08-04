import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import request from "supertest";
import { connectDatabase, closeDatabase } from "../../server/db.mjs";
import { createApplication } from "../../server/app.mjs";
import { seedDatabase } from "../../server/seed.mjs";
import { seedCollections } from "../../server/seed-data.mjs";

let db;
let app;
const as = (userId) => ({ "x-user-id": userId });
const seedRecordIds = Object.values(seedCollections)
  .flat()
  .map((record) => record._id);
const cleanActionAudits = () =>
  db.collection("auditEvents").deleteMany({
    resourceId: { $in: seedRecordIds },
    seedTag: { $exists: false },
  });

before(async () => {
  db = await connectDatabase();
  await cleanActionAudits();
  await seedDatabase(db);
  app = createApplication(db);
});

after(async () => {
  await cleanActionAudits();
  await seedDatabase(db);
  await closeDatabase();
});

describe("connected MongoDB API", { concurrency: false }, () => {
  test("reports database health and role dashboard data", async () => {
    const health = await request(app).get("/api/health").expect(200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.database, "connected_growth_lab");
    const dashboard = await request(app)
      .get("/api/dashboard")
      .set(as("usr-maya"))
      .expect(200);
    assert.ok(dashboard.body.data.metrics.activeProjects >= 1);
    assert.ok(
      dashboard.body.data.priorityWork.every(
        (task) => task.ownerId === "usr-maya",
      ),
    );
  });

  test("creates, updates and archives an organisation with audit history", async () => {
    const created = await request(app)
      .post("/api/organisations")
      .set(as("usr-maya"))
      .send({
        name: "Persona Test Labs",
        sector: "HealthTech",
        stage: "Seed",
        relationshipOwnerId: "usr-maya",
      })
      .expect(201);
    const id = created.body.data._id;
    const updated = await request(app)
      .patch(`/api/organisations/${id}`)
      .set(as("usr-maya"))
      .send({ relationshipHealth: "Healthy" })
      .expect(200);
    assert.equal(updated.body.data.relationshipHealth, "Healthy");
    await request(app)
      .delete(`/api/organisations/${id}`)
      .set(as("usr-maya"))
      .expect(200);
    await request(app)
      .get(`/api/organisations/${id}`)
      .set(as("usr-maya"))
      .expect(404);
    const auditCount = await db
      .collection("auditEvents")
      .countDocuments({ resourceId: id });
    assert.equal(auditCount, 3);
    await db.collection("organisations").deleteOne({ _id: id });
    await db.collection("auditEvents").deleteMany({ resourceId: id });
  });

  test("enforces role-aware writes", async () => {
    await request(app)
      .post("/api/projects")
      .set(as("usr-eleanor"))
      .send({
        name: "Not permitted",
        type: "Internal",
        managerId: "usr-eleanor",
        health: "On track",
        status: "In progress",
        priority: "Medium",
        progress: 0,
      })
      .expect(403);
    const testOrganisationId = `org-permission-${Date.now()}`;
    const membership = await request(app)
      .post("/api/memberships")
      .set(as("usr-eleanor"))
      .send({
        organisationId: testOrganisationId,
        tier: "Member",
        status: "Active",
        startDate: "2026-08-03",
        renewalDate: "2027-08-03",
        relationshipOwnerId: "usr-eleanor",
      })
      .expect(201);
    await request(app)
      .delete(`/api/memberships/${membership.body.data._id}`)
      .set(as("usr-eleanor"))
      .expect(200);
    await db
      .collection("memberships")
      .deleteOne({ _id: membership.body.data._id });
    await db
      .collection("auditEvents")
      .deleteMany({ resourceId: membership.body.data._id });
  });

  test("completes tasks and records the responsible actor", async () => {
    const result = await request(app)
      .post("/api/tasks/task-evidence/actions/complete")
      .set(as("usr-maya"))
      .send({})
      .expect(200);
    assert.equal(result.body.data.status, "Completed");
    const audit = await db
      .collection("auditEvents")
      .findOne({ resourceId: "task-evidence", action: "tasks.complete" });
    assert.equal(audit.actorId, "usr-maya");
  });

  test("persists Gantt plan items, dependencies and versioned baselines", async () => {
    const created = await request(app)
      .post("/api/projects/proj-diagnostic/actions/save-plan-item")
      .set(as("usr-maya"))
      .send({
        name: "Clinical adoption decision",
        kind: "Milestone",
        workstream: "Clinical pathway",
        ownerId: "usr-maya",
        startDate: "2026-09-10",
        endDate: "2026-09-10",
        status: "Planned",
        progress: 0,
        dependencyIds: ["plan-evidence"],
        reportable: true,
      })
      .expect(200);
    const newItem = created.body.data.planItems.find(
      (item) => item.name === "Clinical adoption decision",
    );
    assert.ok(newItem.id.startsWith("plan-"));
    assert.deepEqual(newItem.dependencyIds, ["plan-evidence"]);

    const updated = await request(app)
      .post("/api/projects/proj-diagnostic/actions/save-plan-item")
      .set(as("usr-maya"))
      .send({
        id: newItem.id,
        name: newItem.name,
        kind: newItem.kind,
        workstream: newItem.workstream,
        ownerId: newItem.ownerId,
        startDate: "2026-09-11",
        endDate: "2026-09-11",
        status: "In progress",
        progress: 50,
        dependencyIds: newItem.dependencyIds,
        reportable: true,
      })
      .expect(200);
    assert.equal(
      updated.body.data.planItems.find((item) => item.id === newItem.id)
        .progress,
      50,
    );

    const baseline = await request(app)
      .post("/api/projects/proj-diagnostic/actions/baseline-plan")
      .set(as("usr-maya"))
      .send({})
      .expect(200);
    assert.equal(baseline.body.data.planBaseline.version, 2);
    assert.equal(
      baseline.body.data.planBaseline.itemCount,
      baseline.body.data.planItems.length,
    );
    assert.equal(baseline.body.data.planBaseline.createdBy, "usr-maya");

    await request(app)
      .post("/api/projects/proj-diagnostic/actions/baseline-plan")
      .set(as("usr-eleanor"))
      .send({})
      .expect(403);
  });

  test("verifies evidence and updates the connected output", async () => {
    const result = await request(app)
      .post("/api/evidence/ev-pilot/actions/verify")
      .set(as("usr-hannah"))
      .send({})
      .expect(200);
    assert.equal(result.body.data.status, "Verified");
    const output = await db.collection("outputs").findOne({ _id: "out-pilot" });
    assert.equal(output.status, "Verified");
  });

  test("renews membership without erasing historical periods", async () => {
    const result = await request(app)
      .post("/api/memberships/mem-lawdeck/actions/renew")
      .set(as("usr-eleanor"))
      .send({ tier: "Associate", note: "Member confirmed the next period." })
      .expect(200);
    assert.equal(result.body.data.periods.length, 2);
    assert.ok(result.body.data.periods[0].endDate);
    assert.equal(new Date(result.body.data.renewalDate).getUTCFullYear(), 2027);
    assert.equal(
      result.body.data.renewalNote,
      "Member confirmed the next period.",
    );
  });

  test("blocks incomplete reports and approves ready reports with a named reviewer", async () => {
    await request(app)
      .post("/api/reports/rep-funder/actions/approve")
      .set(as("usr-hannah"))
      .send({})
      .expect(409);
    const result = await request(app)
      .post("/api/reports/rep-membership/actions/approve")
      .set(as("usr-hannah"))
      .send({})
      .expect(200);
    assert.equal(result.body.data.status, "Approved");
    assert.equal(result.body.data.approvedBy, "usr-hannah");
    assert.equal(result.body.data.version, 2);

    const exported = await request(app)
      .get("/api/reports/rep-membership/export")
      .set(as("usr-hannah"))
      .buffer(true)
      .expect("content-type", /application\/pdf/)
      .expect(200);
    assert.ok(exported.body.length > 1_000);

    const submitted = await request(app)
      .post("/api/reports/rep-membership/actions/submit")
      .set(as("usr-hannah"))
      .send({})
      .expect(200);
    assert.equal(submitted.body.data.status, "Submitted");
    assert.equal(submitted.body.data.submittedBy, "usr-hannah");
  });

  test("generates a traceable report draft and records blocker resolutions", async () => {
    const generated = await request(app)
      .post("/api/reports/rep-funder/actions/generate")
      .set(as("usr-hannah"))
      .send({})
      .expect(200);
    assert.ok(
      generated.body.data.sections.every(
        (section) => section.narrative.length >= 40,
      ),
    );
    assert.equal(generated.body.data.generatedBy, "usr-hannah");

    for (const section of generated.body.data.sections.filter(
      (item) => item.blocker,
    )) {
      await request(app)
        .post("/api/reports/rep-funder/actions/resolve-blocker")
        .set(as("usr-hannah"))
        .send({
          sectionId: section.id,
          note: `Reviewed and resolved for integration testing: ${section.blocker}`,
        })
        .expect(200);
    }

    const ready = await request(app)
      .get("/api/reports/rep-funder")
      .set(as("usr-hannah"))
      .expect(200);
    assert.equal(
      ready.body.data.sections.filter((section) => section.blocker).length,
      0,
    );
    assert.ok(
      ready.body.data.sections.every(
        (section) => section.resolvedBy || !section.resolutionNote,
      ),
    );
  });

  test("supports campaign approval and automation recovery", async () => {
    const campaign = await request(app)
      .post("/api/campaigns/camp-showcase/actions/approve")
      .set(as("usr-aisha"))
      .send({})
      .expect(200);
    assert.equal(campaign.body.data.status, "Scheduled");
    const automation = await request(app)
      .post("/api/automations/auto-followup/actions/toggle")
      .set(as("usr-sam"))
      .send({})
      .expect(200);
    assert.equal(automation.body.data.status, "Active");
  });

  test("controls taxonomy changes and rejects duplicate terms", async () => {
    const value = `FinTech QA ${Date.now()}`;
    const created = await request(app)
      .post("/api/taxonomies")
      .set(as("usr-sam"))
      .send({
        category: "Sector",
        value,
        status: "Active",
        ownerId: "usr-sam",
      })
      .expect(201);
    await request(app)
      .post("/api/taxonomies")
      .set(as("usr-sam"))
      .send({
        category: "Sector",
        value,
        status: "Active",
        ownerId: "usr-sam",
      })
      .expect(409);
    await request(app)
      .post("/api/taxonomies")
      .set(as("usr-eleanor"))
      .send({
        category: "Sector",
        value: `${value} blocked`,
        status: "Active",
        ownerId: "usr-eleanor",
      })
      .expect(403);
    await db.collection("taxonomies").deleteOne({ _id: created.body.data._id });
    await db
      .collection("auditEvents")
      .deleteMany({ resourceId: created.body.data._id });
  });

  test("searches connected records across modules", async () => {
    const result = await request(app)
      .get("/api/search?q=CardiaSense")
      .set(as("usr-maya"))
      .expect(200);
    assert.ok(
      result.body.data.some(
        (item) =>
          item.resource === "organisations" && item._id === "org-cardiasense",
      ),
    );
  });
});
