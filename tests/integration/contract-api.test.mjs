import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import request from "supertest";
import { connectDatabase, closeDatabase } from "../../server/db.mjs";
import { createApplication } from "../../server/app.mjs";
import { seedDatabase } from "../../server/seed.mjs";

let db;
let app;
const createdIds = new Set();
const as = (userId) => ({ "x-user-id": userId });

before(async () => {
  process.env.ENABLE_CONTRACT_AGENT = "true";
  process.env.ENABLE_AGENT_FIXTURES = "true";
  db = await connectDatabase();
  await seedDatabase(db);
  app = createApplication(db);
});

after(async () => {
  const ids = [...createdIds];
  for (const collection of [
    "assets",
    "contractImports",
    "extractionProposals",
    "contracts",
    "contractObligations",
    "projectPlanItems",
    "projectPlanBaselines",
    "eventCommitments",
    "events",
    "outputs",
    "workbookDefinitions",
    "financialSummaries",
    "outboxEvents",
    "agentRuns",
    "projects",
  ]) {
    await db.collection(collection).deleteMany({
      $or: [
        { _id: { $in: ids } },
        { importId: { $in: ids } },
        { contractImportId: { $in: ids } },
        { projectId: { $in: ids } },
      ],
      seedTag: { $exists: false },
    });
  }
  await db.collection("auditEvents").deleteMany({
    "details.testRun": true,
  });
  delete process.env.ENABLE_CONTRACT_AGENT;
  delete process.env.ENABLE_AGENT_FIXTURES;
  await closeDatabase();
});

describe("contract intelligence API", { concurrency: false }, () => {
  test("requires the feature flag and upload permission", async () => {
    const denied = await request(app)
      .post("/api/contract-imports")
      .set(as("usr-eleanor"))
      .send({
        importId: `import-denied-${Date.now()}`,
        assetIds: ["asset-contract-api"],
      })
      .expect(403);
    assert.match(denied.body.error, /permitted/i);
  });

  test("rejects mismatched asset purposes, owners and file declarations before upload", async () => {
    await request(app)
      .post("/api/assets/upload-token")
      .set(as("usr-maya"))
      .send({
        purpose: "CONTRACT_SOURCE",
        ownerType: "event",
        ownerId: `event-invalid-${Date.now()}`,
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        size: 1024,
      })
      .expect(400);

    await request(app)
      .post("/api/assets/upload-token")
      .set(as("usr-maya"))
      .send({
        purpose: "CONTRACT_SOURCE",
        ownerType: "contractImport",
        ownerId: `import-invalid-${Date.now()}`,
        fileName: "contract.exe",
        mimeType: "application/pdf",
        size: 1024,
      })
      .expect(400);
  });

  test("keeps imports quarantined until every source file is clean", async () => {
    const assetId = `asset-contract-quarantine-${Date.now()}`;
    const importId = `import-contract-quarantine-${Date.now()}`;
    createdIds.add(assetId);
    await db.collection("assets").insertOne({
      _id: assetId,
      name: "Pending contract.pdf",
      pathname: `contracts/test/source/${assetId}.pdf`,
      mimeType: "application/pdf",
      size: 1000,
      purpose: "CONTRACT_SOURCE",
      ownerType: "contractImport",
      ownerId: importId,
      quarantineStatus: "PENDING",
      createdAt: new Date(),
      createdBy: "usr-maya",
    });
    const created = await request(app)
      .post("/api/contract-imports")
      .set(as("usr-maya"))
      .send({ importId, assetIds: [assetId], name: "Pending contract" })
      .expect(201);
    createdIds.add(created.body.data._id);
    assert.equal(created.body.data.state, "QUARANTINED");
    await request(app)
      .post(`/api/contract-imports/${created.body.data._id}/actions/start`)
      .set(as("usr-maya"))
      .send({ fixture: {} })
      .expect(409);
  });

  test("extracts, reviews and atomically materializes a contract", async () => {
    const assetId = `asset-contract-api-${Date.now()}`;
    const proposedImportId = `import-contract-api-${Date.now()}`;
    createdIds.add(assetId);
    await db.collection("assets").insertOne({
      _id: assetId,
      name: "Founder programme contract.pdf",
      pathname: `contracts/test/source/${assetId}.pdf`,
      mimeType: "application/pdf",
      size: 1000,
      purpose: "CONTRACT_SOURCE",
      ownerType: "contractImport",
      ownerId: proposedImportId,
      quarantineStatus: "CLEAN",
      createdAt: new Date(),
      createdBy: "usr-maya",
    });

    const created = await request(app)
      .post("/api/contract-imports")
      .set(as("usr-maya"))
      .send({
        importId: proposedImportId,
        assetIds: [assetId],
        name: "Founder Growth contract",
      })
      .expect(201);
    const importId = created.body.data._id;
    createdIds.add(importId);
    assert.equal(created.body.data.state, "UPLOADED");

    const started = await request(app)
      .post(`/api/contract-imports/${importId}/actions/start`)
      .set(as("usr-maya"))
      .send({
        fixture: {
          project: {
            name: "Founder Growth Programme",
            type: "Business support",
            startDate: "2026-04-01",
            endDate: "2027-03-31",
            description: "Business support for regional founders.",
            managerId: "usr-maya",
            leadId: "usr-maya",
            reportingToId: "usr-hannah",
          },
          projectSourceRefs: [
            {
              assetId,
              locatorType: "pdf_page",
              page: 1,
              section: "Project details",
              range: null,
              excerpt: "Founder Growth Programme",
              excerptHash: "fixture-hash",
            },
          ],
          obligations: [
            {
              type: "EVENT",
              title: "Deliver ten founder events",
              target: { value: 10, unit: "events" },
              sourceRefs: [
                {
                  assetId,
                  locatorType: "pdf_page",
                  page: 9,
                  section: "Delivery",
                  range: null,
                  excerpt: "Deliver ten founder events.",
                  excerptHash: "fixture-event-hash",
                },
              ],
            },
          ],
          outputs: [
            {
              code: "BUS-01",
              name: "Businesses receiving support",
              description: "Businesses supported through the programme",
              targetValue: 40,
              targetUnit: "businesses",
              reportingPeriod: "2026/27",
              evidenceRequirements: ["SUPPORT_RECORD"],
              sourceRefs: [],
            },
          ],
          reporting: { modules: ["events", "performance"] },
          finance: {
            contractValue: 100000,
            approvedBudget: 100000,
            currency: "GBP",
            matchFunding: null,
            sourceRefs: [
              {
                assetId,
                locatorType: "pdf_page",
                page: 12,
                section: "Finance",
                range: null,
                excerpt: "Total grant award £100,000.",
                excerptHash: "fixture-finance-hash",
              },
            ],
          },
          coverage: [
            {
              clause: "Delivery requirements, page 9",
              status: "REVIEW_REQUIRED",
              reason: "Mapped to the founder events obligation",
              sourceRefs: [],
            },
          ],
        },
      })
      .expect(200);
    assert.equal(started.body.data.state, "PM_REVIEW");

    const linkedOutput = await request(app)
      .patch(`/api/contract-imports/${importId}/proposal`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: started.body.data.version,
        patch: {
          sourceLink: {
            section: "output",
            index: 0,
            assetId,
            locatorType: "pdf_page",
            page: 10,
            sectionLabel: "Outputs",
            range: "",
            excerpt: "Support 40 businesses.",
          },
        },
      })
      .expect(200);
    const linkedCoverage = await request(app)
      .patch(`/api/contract-imports/${importId}/proposal`)
      .set(as("usr-hannah"))
      .send({
        expectedVersion: linkedOutput.body.data.version,
        patch: {
          sourceLink: {
            section: "coverage",
            index: 0,
            assetId,
            locatorType: "pdf_page",
            page: 9,
            sectionLabel: "Delivery requirements",
            range: "",
            excerpt: "Deliver ten founder events.",
          },
        },
      })
      .expect(200);
    const reviewedCoverage = await request(app)
      .patch(`/api/contract-imports/${importId}/proposal`)
      .set(as("usr-hannah"))
      .send({
        expectedVersion: linkedCoverage.body.data.version,
        patch: {
          coverageResolution: {
            index: 0,
            status: "EXTRACTED",
            reason: "Confirmed against the linked contract page",
          },
        },
      })
      .expect(200);
    assert.equal(
      reviewedCoverage.body.data.proposal.coverage[0].status,
      "EXTRACTED",
    );
    assert.equal(
      reviewedCoverage.body.data.proposal.outputs[0].sourceRefs.length,
      1,
    );

    await request(app)
      .post(`/api/contract-imports/${importId}/actions/approve-operational`)
      .set(as("usr-maya"))
      .send({ expectedVersion: started.body.data.version })
      .expect(409);

    const operational = await request(app)
      .post(`/api/contract-imports/${importId}/actions/approve-operational`)
      .set(as("usr-maya"))
      .send({ expectedVersion: reviewedCoverage.body.data.version })
      .expect(200);
    assert.equal(operational.body.data.state, "IMPACT_REVIEW");

    await request(app)
      .post(`/api/contract-imports/${importId}/actions/approve-impact`)
      .set(as("usr-maya"))
      .send({ expectedVersion: operational.body.data.version })
      .expect(403);

    const impact = await request(app)
      .post(`/api/contract-imports/${importId}/actions/approve-impact`)
      .set(as("usr-hannah"))
      .send({ expectedVersion: operational.body.data.version })
      .expect(200);
    assert.equal(impact.body.data.state, "ACTIVE");
    assert.ok(impact.body.data.projectId);
    createdIds.add(impact.body.data.projectId);

    const project = await db.collection("projects").findOne({
      _id: impact.body.data.projectId,
    });
    assert.equal(project.name, "Founder Growth Programme");
    const commitment = await db.collection("eventCommitments").findOne({
      projectId: project._id,
    });
    assert.equal(commitment.targetCount, 10);
    assert.equal(
      await db.collection("events").countDocuments({ projectId: project._id }),
      0,
    );
    assert.equal(
      await db
        .collection("projectPlanItems")
        .countDocuments({ projectId: project._id }),
      1,
    );
    const output = await db.collection("outputs").findOne({
      projectId: project._id,
    });
    assert.equal(output.targetValue, 40);
    assert.equal(output.quantity, 0);
    const finance = await db.collection("financialSummaries").findOne({
      projectId: project._id,
    });
    assert.equal(finance.budget, 100000);
    assert.equal(finance.actual, null);
    assert.equal(finance.status, "Pending approval");
  });
});
