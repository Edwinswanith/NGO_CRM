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

  test("serves seeded personas only when temporary production demo mode is explicit", async () => {
    const keys = [
      "NODE_ENV",
      "ENABLE_ENTRA_AUTH",
      "ENABLE_DEMO_PERSONAS",
      "ENABLE_PRODUCTION_DEMO",
    ];
    const previous = Object.fromEntries(
      keys.map((key) => [key, process.env[key]]),
    );
    try {
      Object.assign(process.env, {
        NODE_ENV: "production",
        ENABLE_ENTRA_AUTH: "false",
        ENABLE_DEMO_PERSONAS: "true",
        ENABLE_PRODUCTION_DEMO: "true",
      });

      const personas = await request(app)
        .get("/api/session/personas")
        .expect(200);
      assert.ok(personas.body.data.some((user) => user._id === "usr-maya"));

      const dashboard = await request(app)
        .get("/api/dashboard")
        .set(as("usr-maya"))
        .expect(200);
      assert.ok(dashboard.body.data.metrics.activeProjects >= 1);

      process.env.ENABLE_PRODUCTION_DEMO = "false";
      await request(app).get("/api/session/personas").expect(404);
      await request(app).get("/api/dashboard").set(as("usr-maya")).expect(503);
    } finally {
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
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

  test("allows only the project creator to delete after typing DELETE", async () => {
    const relatedIds = {
      task: `task-delete-${Date.now()}`,
      event: `event-delete-${Date.now()}`,
    };
    let projectId;
    try {
      const created = await request(app)
        .post("/api/projects")
        .set(as("usr-maya"))
        .send({
          name: "Creator deletion test",
          type: "Internal delivery",
          managerId: "usr-maya",
          health: "On track",
          status: "In progress",
          priority: "Medium",
          progress: 0,
        })
        .expect(201);
      projectId = created.body.data._id;
      assert.equal(created.body.data.createdBy, "usr-maya");

      await Promise.all([
        db.collection("tasks").insertOne({
          _id: relatedIds.task,
          projectId,
          title: "Linked task",
          archived: false,
        }),
        db.collection("events").insertOne({
          _id: relatedIds.event,
          projectId,
          name: "Linked event",
          archived: false,
        }),
      ]);

      const missingConfirmation = await request(app)
        .delete(`/api/projects/${projectId}`)
        .set(as("usr-maya"))
        .send({});
      assert.equal(missingConfirmation.status, 400);
      assert.match(missingConfirmation.body.error, /type DELETE/i);

      const wrongConfirmation = await request(app)
        .delete(`/api/projects/${projectId}`)
        .set(as("usr-maya"))
        .send({ confirmation: "delete" });
      assert.equal(wrongConfirmation.status, 400);

      const anotherUser = await request(app)
        .delete(`/api/projects/${projectId}`)
        .set(as("usr-sam"))
        .send({ confirmation: "DELETE" });
      assert.equal(anotherUser.status, 403);
      assert.match(anotherUser.body.error, /created this project/i);

      const deleted = await request(app)
        .delete(`/api/projects/${projectId}`)
        .set(as("usr-maya"))
        .send({ confirmation: "DELETE" })
        .expect(200);
      assert.equal(deleted.body.data._id, projectId);
      assert.equal(deleted.body.data.archivedBy, "usr-maya");

      await request(app)
        .get(`/api/projects/${projectId}`)
        .set(as("usr-maya"))
        .expect(404);
      assert.equal(
        await db.collection("tasks").countDocuments({
          _id: relatedIds.task,
          archived: true,
          archivedBy: "usr-maya",
        }),
        1,
      );
      assert.equal(
        await db.collection("events").countDocuments({
          _id: relatedIds.event,
          archived: true,
          archivedBy: "usr-maya",
        }),
        1,
      );
      assert.equal(
        await db.collection("auditEvents").countDocuments({
          resourceId: projectId,
          action: "project.deleted",
          actorId: "usr-maya",
        }),
        1,
      );
    } finally {
      if (projectId) {
        await db.collection("projects").deleteOne({ _id: projectId });
        await db.collection("auditEvents").deleteMany({
          resourceId: { $in: [projectId, relatedIds.task, relatedIds.event] },
        });
      }
      await db.collection("tasks").deleteOne({ _id: relatedIds.task });
      await db.collection("events").deleteOne({ _id: relatedIds.event });
    }
  });

  test("requires every newly created event to reference an existing project", async () => {
    const marker = `Project linked event ${Date.now()}`;
    const eventInput = {
      name: marker,
      type: "Workshop",
      ownerId: "usr-aisha",
      status: "Planning",
      startDate: "2026-09-22",
      venue: "Innovation Hub",
      capacity: 40,
      registrations: 0,
      attended: 0,
      campaignReach: 0,
    };
    try {
      const missingProject = await request(app)
        .post("/api/events")
        .set(as("usr-aisha"))
        .send(eventInput);
      assert.equal(missingProject.status, 400);
      assert.match(missingProject.body.error, /select a project/i);

      const unknownProject = await request(app)
        .post("/api/events")
        .set(as("usr-aisha"))
        .send({ ...eventInput, projectId: "proj-does-not-exist" });
      assert.equal(unknownProject.status, 400);
      assert.match(unknownProject.body.error, /project/i);

      const created = await request(app)
        .post("/api/events")
        .set(as("usr-aisha"))
        .send({ ...eventInput, projectId: "proj-showcase" })
        .expect(201);
      assert.equal(created.body.data.projectId, "proj-showcase");

      const projectEvents = await request(app)
        .get("/api/events?projectId=proj-showcase")
        .set(as("usr-aisha"))
        .expect(200);
      assert.ok(
        projectEvents.body.data.some(
          (event) => event._id === created.body.data._id,
        ),
      );
    } finally {
      const records = await db
        .collection("events")
        .find({ name: marker })
        .project({ _id: 1 })
        .toArray();
      const ids = records.map((record) => record._id);
      await db.collection("events").deleteMany({ _id: { $in: ids } });
      await db
        .collection("auditEvents")
        .deleteMany({ resourceId: { $in: ids } });
    }
  });

  test("allows a legacy event to be linked once but prevents moving it between projects", async () => {
    const eventId = `event-legacy-link-${Date.now()}`;
    await db.collection("events").insertOne({
      _id: eventId,
      name: "Legacy unlinked workshop",
      type: "Workshop",
      ownerId: "usr-aisha",
      status: "PLANNING",
      startDate: new Date("2026-09-24T09:00:00Z"),
      endDate: new Date("2026-09-24T16:00:00Z"),
      venue: "Innovation Hub",
      capacity: 30,
      trackingMode: "AGGREGATE",
      version: 1,
    });
    try {
      const linked = await request(app)
        .patch(`/api/events/${eventId}`)
        .set(as("usr-aisha"))
        .send({ expectedVersion: 1, projectId: "proj-showcase" })
        .expect(200);
      assert.equal(linked.body.data.projectId, "proj-showcase");

      const moved = await request(app)
        .patch(`/api/events/${eventId}`)
        .set(as("usr-aisha"))
        .send({ expectedVersion: 2, projectId: "proj-diagnostic" });
      assert.equal(moved.status, 409);
      assert.match(moved.body.error, /cannot be moved/i);
    } finally {
      await db.collection("events").deleteOne({ _id: eventId });
      await db.collection("eventAttendanceSummaries").deleteMany({ eventId });
    }
  });

  test("manages a project's company outreach, contacts, interactions, support and idempotent imports", async () => {
    const suffix = String(Date.now());
    const createdIds = [];
    const companyNumber = `91${suffix.slice(-6)}`;
    const importNumber = `82${suffix.slice(-6)}`;
    try {
      const company = await request(app)
        .post("/api/projects/proj-diagnostic/companies")
        .set(as("usr-maya"))
        .send({
          companyName: `Outreach Labs ${suffix}`,
          companyNumber,
          website: `https://outreach-${suffix}.example`,
          sector: "HealthTech",
          ownerId: "usr-maya",
          stage: "TO_CONTACT",
          primaryContactName: "Alex Morgan",
          primaryContactEmail: `alex-${suffix}@example.org`,
        })
        .expect(201);
      createdIds.push(
        company.body.data._id,
        company.body.data.organisationId,
        company.body.data.primaryContact._id,
      );

      const secondContact = await request(app)
        .post(
          `/api/projects/proj-diagnostic/companies/${company.body.data._id}/contacts`,
        )
        .set(as("usr-maya"))
        .send({
          name: "Priya Shah",
          email: `priya-${suffix}@example.org`,
          role: "Operations Director",
          isPrimary: false,
        })
        .expect(201);
      createdIds.push(secondContact.body.data._id);

      const interaction = await request(app)
        .post(
          `/api/projects/proj-diagnostic/companies/${company.body.data._id}/interactions`,
        )
        .set(as("usr-maya"))
        .send({
          type: "EMAIL_SENT",
          occurredAt: "2026-08-10T09:30:00.000Z",
          contactId: secondContact.body.data._id,
          subject: "Business support follow-up",
          notes: "Shared the programme eligibility information.",
          direction: "OUTBOUND",
          responseStatus: "AWAITING_RESPONSE",
          nextAction: "Check whether Priya wants to apply",
          followUpAt: "2026-08-17T09:30:00.000Z",
          confidentiality: "INTERNAL",
        })
        .expect(201);
      createdIds.push(interaction.body.data._id, interaction.body.data.taskId);

      const support = await request(app)
        .post(
          `/api/projects/proj-diagnostic/companies/${company.body.data._id}/support-activities`,
        )
        .set(as("usr-maya"))
        .send({
          type: "ADVISORY_SESSION",
          occurredAt: "2026-08-10T10:30:00.000Z",
          durationMinutes: 45,
          method: "ONLINE",
          need: "Commercial planning",
          intervention: "Reviewed routes to market and immediate actions.",
          outcome: "Company agreed a three-step action plan.",
          evidence: "Adviser session note",
          indicatorCode: "BUSINESS_SUPPORTED",
          reportable: true,
        })
        .expect(201);
      createdIds.push(support.body.data._id);

      const detail = await request(app)
        .get(`/api/projects/proj-diagnostic/companies/${company.body.data._id}`)
        .set(as("usr-maya"))
        .expect(200);
      assert.equal(detail.body.data.contacts.length, 2);
      assert.equal(detail.body.data.interactions.length, 1);
      assert.equal(detail.body.data.supportActivities.length, 1);
      assert.equal(detail.body.data.totalSupportMinutes, 45);

      const list = await request(app)
        .get(`/api/projects/proj-diagnostic/outreach?q=Outreach&limit=20`)
        .set(as("usr-maya"))
        .expect(200);
      assert.equal(list.body.meta.total, 1);
      assert.equal(list.body.data[0].primaryContact.name, "Alex Morgan");
      assert.equal(list.body.data[0].nextFollowUpAt.slice(0, 10), "2026-08-17");

      const matchOrganisation = await request(app)
        .post("/api/organisations")
        .set(as("usr-maya"))
        .send({
          name: `Import Match ${suffix}`,
          companyNumber: importNumber,
          sector: "Technology",
          stage: "Growth",
          relationshipOwnerId: "usr-maya",
        })
        .expect(201);
      createdIds.push(matchOrganisation.body.data._id);

      const preview = await request(app)
        .post("/api/projects/proj-diagnostic/company-imports/preview")
        .set(as("usr-maya"))
        .send({
          fileName: "companies.csv",
          rows: [
            {
              companyName: `Renamed import ${suffix}`,
              companyNumber: importNumber,
              contactName: "Morgan Lee",
              contactEmail: `morgan-${suffix}@example.net`,
            },
            {
              companyName: `Fresh import ${suffix}`,
              website: `https://fresh-${suffix}.example`,
              contactName: "Jo Green",
              contactEmail: `jo-${suffix}@example.net`,
            },
          ],
        })
        .expect(201);
      createdIds.push(preview.body.data._id);
      assert.deepEqual(
        preview.body.data.rows.map((row) => row.status),
        ["MATCHED", "NEW"],
      );

      const committed = await request(app)
        .post(
          `/api/projects/proj-diagnostic/company-imports/${preview.body.data._id}/actions/commit`,
        )
        .set(as("usr-maya"))
        .send({})
        .expect(200);
      assert.equal(committed.body.data.summary.linked, 2);
      createdIds.push(...committed.body.data.createdRecordIds);

      const repeated = await request(app)
        .post(
          `/api/projects/proj-diagnostic/company-imports/${preview.body.data._id}/actions/commit`,
        )
        .set(as("usr-maya"))
        .send({})
        .expect(200);
      assert.equal(repeated.body.data.summary.linked, 2);
      assert.equal(
        await db.collection("projectCompanies").countDocuments({
          importId: preview.body.data._id,
        }),
        2,
      );
    } finally {
      const links = await db
        .collection("projectCompanies")
        .find({
          projectId: "proj-diagnostic",
          $or: [
            { organisationId: { $in: createdIds } },
            { importId: { $in: createdIds } },
          ],
        })
        .toArray();
      const linkIds = links.map((item) => item._id);
      const orgIds = links.map((item) => item.organisationId);
      const cleanupIds = [...new Set([...createdIds, ...linkIds, ...orgIds])];
      await Promise.all([
        db.collection("projectContacts").deleteMany({
          $or: [
            { projectCompanyId: { $in: linkIds } },
            { _id: { $in: cleanupIds } },
          ],
        }),
        db.collection("projectInteractions").deleteMany({
          $or: [
            { projectCompanyId: { $in: linkIds } },
            { _id: { $in: cleanupIds } },
          ],
        }),
        db.collection("supportActivities").deleteMany({
          $or: [
            { projectCompanyId: { $in: linkIds } },
            { _id: { $in: cleanupIds } },
          ],
        }),
        db
          .collection("tasks")
          .deleteMany({ projectCompanyId: { $in: linkIds } }),
        db.collection("projectCompanies").deleteMany({ _id: { $in: linkIds } }),
        db.collection("outreachImportJobs").deleteMany({
          _id: { $in: cleanupIds },
        }),
        db.collection("organisations").deleteMany({ _id: { $in: cleanupIds } }),
        db
          .collection("auditEvents")
          .deleteMany({ resourceId: { $in: cleanupIds } }),
      ]);
    }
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

  test("moves an owned task between board columns with validated status and audit history", async () => {
    const taskId = `task-board-move-${Date.now()}`;
    await db.collection("tasks").insertOne({
      _id: taskId,
      title: "Board movement test",
      type: "Project",
      ownerId: "usr-maya",
      status: "Due now",
      priority: "Medium",
      dueDate: new Date("2026-08-12T00:00:00Z"),
    });
    try {
      const moved = await request(app)
        .post(`/api/tasks/${taskId}/actions/move`)
        .set(as("usr-maya"))
        .send({ status: "In progress" })
        .expect(200);
      assert.equal(moved.body.data.status, "In progress");

      await request(app)
        .post(`/api/tasks/${taskId}/actions/move`)
        .set(as("usr-maya"))
        .send({ status: "Not a board column" })
        .expect(400);

      await request(app)
        .post(`/api/tasks/${taskId}/actions/move`)
        .set(as("usr-aisha"))
        .send({ status: "Waiting" })
        .expect(403);

      const completed = await request(app)
        .post(`/api/tasks/${taskId}/actions/move`)
        .set(as("usr-maya"))
        .send({ status: "Completed" })
        .expect(200);
      assert.ok(completed.body.data.completedAt);
      assert.equal(completed.body.data.completedBy, "usr-maya");

      const reopened = await request(app)
        .post(`/api/tasks/${taskId}/actions/move`)
        .set(as("usr-maya"))
        .send({ status: "Waiting" })
        .expect(200);
      assert.equal(reopened.body.data.completedAt, null);
      assert.equal(reopened.body.data.completedBy, null);

      const audit = await db.collection("auditEvents").findOne({
        resourceId: taskId,
        action: "tasks.move",
      });
      assert.equal(audit.actorId, "usr-maya");
    } finally {
      await db.collection("tasks").deleteOne({ _id: taskId });
      await db.collection("auditEvents").deleteMany({ resourceId: taskId });
    }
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

    const collectionView = await request(app)
      .get("/api/projects/proj-diagnostic/plan-items")
      .set(as("usr-maya"))
      .expect(200);
    assert.ok(Array.isArray(collectionView.body.data));
    assert.ok(
      collectionView.body.data.some(
        (item) => item.name === "Clinical adoption decision",
      ),
    );

    await request(app)
      .post("/api/projects/proj-diagnostic/actions/baseline-plan")
      .set(as("usr-eleanor"))
      .send({})
      .expect(403);
  });

  test("adapts legacy events to the controlled lifecycle and attendance model", async () => {
    const event = await request(app)
      .get("/api/events/evt-healthtech")
      .set(as("usr-maya"))
      .expect(200);
    assert.equal(event.body.data.status, "REGISTRATION_OPEN");
    assert.equal(event.body.data.trackingMode, "AGGREGATE");

    const attendance = await request(app)
      .get("/api/events/evt-healthtech/attendance-summary")
      .set(as("usr-maya"))
      .expect(200);
    assert.equal(attendance.body.data.registrations, 264);
    assert.equal(attendance.body.data.migratedFromLegacy, true);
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
