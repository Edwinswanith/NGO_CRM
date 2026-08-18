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
    "contractProjectSpecs",
    "contractSourceUnits",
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

  test("allows only the package creator to delete after typing DELETE", async () => {
    const timestamp = Date.now();
    const assetId = `asset-contract-delete-${timestamp}`;
    const importId = `import-contract-delete-${timestamp}`;
    createdIds.add(assetId);
    createdIds.add(importId);
    await db.collection("assets").insertOne({
      _id: assetId,
      name: "Delete me.docx",
      pathname: `contracts/test/source/${assetId}.docx`,
      storageProvider: "local",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 1000,
      purpose: "CONTRACT_SOURCE",
      ownerType: "contractImport",
      ownerId: importId,
      quarantineStatus: "CLEAN",
      createdAt: new Date(),
      createdBy: "usr-maya",
    });
    await db.collection("contractImports").insertOne({
      _id: importId,
      name: "Delete test package",
      assetIds: [assetId],
      state: "PM_REVIEW",
      version: 1,
      approvals: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: "usr-maya",
    });
    await db.collection("extractionProposals").insertOne({
      _id: `proposal-${timestamp}`,
      importId,
      proposal: {},
    });

    const missingConfirmation = await request(app)
      .delete(`/api/contract-imports/${importId}`)
      .set(as("usr-maya"))
      .send({ confirmation: "delete" })
      .expect(400);
    assert.match(missingConfirmation.body.error, /type DELETE/i);

    const wrongUser = await request(app)
      .delete(`/api/contract-imports/${importId}`)
      .set(as("usr-hannah"))
      .send({ confirmation: "DELETE" })
      .expect(403);
    assert.match(wrongUser.body.error, /created this contract package/i);

    const deleted = await request(app)
      .delete(`/api/contract-imports/${importId}`)
      .set(as("usr-maya"))
      .send({ confirmation: "DELETE" })
      .expect(200);
    assert.equal(deleted.body.data.archived, true);

    const [archivedImport, archivedAsset, archivedProposal] = await Promise.all(
      [
        db.collection("contractImports").findOne({ _id: importId }),
        db.collection("assets").findOne({ _id: assetId }),
        db.collection("extractionProposals").findOne({ importId }),
      ],
    );
    assert.equal(archivedImport.deletedBy, "usr-maya");
    assert.equal(archivedAsset.archived, true);
    assert.equal(archivedProposal.archived, true);

    await request(app)
      .get(`/api/contract-imports/${importId}`)
      .set(as("usr-maya"))
      .expect(404);
    const list = await request(app)
      .get("/api/contract-imports")
      .set(as("usr-maya"))
      .expect(200);
    assert.equal(
      list.body.data.some((record) => record._id === importId),
      false,
    );
  });

  test("retains source files when deleting a package linked to an active contract", async () => {
    const timestamp = Date.now();
    const assetId = `asset-active-package-${timestamp}`;
    const importId = `import-active-package-${timestamp}`;
    const contractId = `contract-active-package-${timestamp}`;
    const projectId = `project-active-package-${timestamp}`;
    createdIds.add(assetId);
    createdIds.add(importId);
    createdIds.add(contractId);
    await db.collection("assets").insertOne({
      _id: assetId,
      name: "Active agreement.pdf",
      pathname: `contracts/test/source/${assetId}.pdf`,
      storageProvider: "local",
      mimeType: "application/pdf",
      size: 1000,
      purpose: "CONTRACT_SOURCE",
      ownerType: "contractImport",
      ownerId: importId,
      quarantineStatus: "CLEAN",
      createdAt: new Date(),
      createdBy: "usr-maya",
    });
    await db.collection("contractImports").insertOne({
      _id: importId,
      name: "Active contract package",
      assetIds: [assetId],
      state: "ACTIVE",
      version: 1,
      approvals: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: "usr-maya",
    });
    await db.collection("contracts").insertOne({
      _id: contractId,
      importId,
      projectId,
      assetIds: [assetId],
      status: "ACTIVE",
      createdAt: new Date(),
      createdBy: "usr-maya",
    });

    const deleted = await request(app)
      .delete(`/api/contract-imports/${importId}`)
      .set(as("usr-maya"))
      .send({ confirmation: "DELETE" })
      .expect(200);
    assert.equal(deleted.body.meta.sourceAssetsRetained, true);
    assert.equal(
      (await db.collection("assets").findOne({ _id: assetId })).archived,
      undefined,
    );
    assert.equal(
      (await db.collection("contracts").findOne({ _id: contractId })).status,
      "ACTIVE",
    );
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

  test("repairs stale citation ids and rechecks an existing proposal", async () => {
    const timestamp = Date.now();
    const importId = `import-recheck-citations-${timestamp}`;
    const sourceUnitId = `source-recheck-citations-${timestamp}`;
    const assetId = `asset-recheck-citations-${timestamp}`;
    const excerpt = "GRANT PERIOD: 1st April 2025 to 31st March 2026";
    createdIds.add(importId);
    createdIds.add(sourceUnitId);
    createdIds.add(assetId);

    await db.collection("contractSourceUnits").insertOne({
      _id: sourceUnitId,
      importId,
      assetId,
      locatorType: "paragraph",
      paragraph: 12,
      section: "Paragraph 12",
      text: excerpt,
      createdAt: new Date(),
    });
    await db.collection("contractImports").insertOne({
      _id: importId,
      name: "Citation recheck",
      state: "PM_REVIEW",
      version: 1,
      ownerId: "usr-maya",
      createdBy: "usr-maya",
      approvals: {},
      proposal: {
        project: {
          endDate: {
            value: "2026-03-31",
            status: "EXPLICIT",
            compositeConfidence: 0.8,
            sourceRefs: [
              {
                sourceUnitId: "source-stale-citation",
                assetId,
                locatorType: "paragraph",
                paragraph: 12,
                section: "Paragraph 12",
                excerpt,
              },
            ],
            reviewNote: null,
          },
          managerId: {
            value: "usr-maya",
            status: "EXPLICIT",
            compositeConfidence: 1,
            sourceRefs: [],
            reviewNote: "Assigned by Maya Patel",
            origin: "HUMAN",
            humanConfirmedBy: "usr-maya",
            humanConfirmedAt: new Date(),
          },
        },
        planItems: [],
        obligations: [
          {
            id: "grant-period",
            title: "Grant Period",
            type: "MILESTONE",
            startDate: "2025-04-01",
            endDate: "2026-03-31",
            sourceRefs: [
              {
                sourceUnitId,
                assetId,
                locatorType: "paragraph",
                paragraph: 12,
                section: "Paragraph 12",
                excerpt,
              },
            ],
          },
          {
            id: "planned-end",
            title: "Project Planned End Date",
            type: "MILESTONE",
            startDate: "2026-03-31",
            endDate: "2026-03-31",
            sourceRefs: [],
          },
        ],
        outputs: [],
        coverage: [],
        finance: null,
      },
      validationIssues: [
        {
          code: "AMBIGUOUS_SOURCE_WORDING",
          severity: "REVIEW_REQUIRED",
          path: "sourceUnit.warning",
          message: "Confirm the intended wording",
          sourceRefs: [],
        },
        {
          code: "SOURCE_EXCERPT_MISMATCH",
          severity: "BLOCKER",
          path: "project.endDate",
          message: "project.endDate is not supported by its quoted source",
          sourceRefs: [],
        },
        {
          code: "MISSING_SOURCE_REFERENCE",
          severity: "BLOCKER",
          path: "project.managerId",
          message: "project.managerId has no source reference",
          sourceRefs: [],
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const rechecked = await request(app)
      .post(`/api/contract-imports/${importId}/actions/recheck-sources`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: 1,
        reason: "Recheck citations against the parsed source package",
      })
      .expect(200);

    assert.equal(
      rechecked.body.data.proposal.project.endDate.sourceRefs[0].sourceUnitId,
      sourceUnitId,
    );
    assert.equal(rechecked.body.meta.sourceIssueCount, 0);
    assert.deepEqual(
      rechecked.body.data.proposal.obligations.map((item) => item.title),
      ["Grant Period"],
    );
    assert.equal(
      rechecked.body.data.validationIssues.some(
        (issue) =>
          issue.code === "SOURCE_EXCERPT_MISMATCH" ||
          issue.path === "project.managerId",
      ),
      false,
    );
    assert.equal(
      rechecked.body.data.validationIssues.some(
        (issue) => issue.code === "AMBIGUOUS_SOURCE_WORDING",
      ),
      true,
    );
  });

  test("resolves a missing citation from stored evidence and revalidates automatically", async () => {
    const timestamp = Date.now();
    const importId = `import-resolve-citation-${timestamp}`;
    const sourceUnitId = `source-resolve-citation-${timestamp}`;
    const assetId = `asset-resolve-citation-${timestamp}`;
    const excerpt =
      "The Recipient shall record in its financial reports the amount of Match Funding it receives including details of how it is used.";
    createdIds.add(importId);
    createdIds.add(sourceUnitId);
    createdIds.add(assetId);

    await db.collection("contractSourceUnits").insertOne({
      _id: sourceUnitId,
      importId,
      assetId,
      locatorType: "paragraph",
      paragraph: 154,
      section: "Paragraph 154",
      text: `5.7 ${excerpt}`,
      createdAt: new Date(),
    });
    await db.collection("contractImports").insertOne({
      _id: importId,
      name: "Citation resolution",
      state: "PM_REVIEW",
      version: 2,
      ownerId: "usr-maya",
      createdBy: "usr-maya",
      approvals: { operational: { approvedBy: "usr-maya" } },
      proposal: {
        project: {},
        obligations: [
          {
            id: "obligation-match-funding",
            title: "Record Match Funding in Financial Reports",
            description: excerpt,
            sourceRefs: [],
          },
        ],
        outputs: [],
        planItems: [],
        coverage: [],
        finance: null,
      },
      validationIssues: [
        {
          code: "AMBIGUOUS_SOURCE_WORDING",
          severity: "REVIEW_REQUIRED",
          path: "sourceUnit.warning",
          message: "Confirm the intended wording",
          sourceRefs: [],
        },
        {
          code: "MISSING_SOURCE_REFERENCE",
          severity: "BLOCKER",
          path: "obligations.0",
          message: "obligations.0 has no source reference",
          sourceRefs: [],
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const suggestions = await request(app)
      .get(`/api/contract-imports/${importId}/source-suggestions`)
      .query({ path: "obligations.0" })
      .set(as("usr-maya"))
      .expect(200);
    assert.equal(suggestions.body.data[0].sourceUnitId, sourceUnitId);
    assert.equal(suggestions.body.data[0].matchType, "EXACT");
    assert.equal(suggestions.body.data[0].excerpt, excerpt);

    const resolved = await request(app)
      .post(`/api/contract-imports/${importId}/actions/resolve-validation`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: 2,
        path: "obligations.0",
        decision: "USE_SOURCE",
        sourceUnitId,
        reason: "Clause 5.7 directly supports this obligation",
      })
      .expect(200);

    assert.equal(resolved.body.data.version, 3);
    assert.deepEqual(resolved.body.data.approvals, {});
    assert.equal(
      resolved.body.data.proposal.obligations[0].sourceRefs[0].sourceUnitId,
      sourceUnitId,
    );
    assert.equal(resolved.body.meta.remainingBlockerCount, 0);
    assert.equal(
      resolved.body.data.validationIssues.some(
        (issue) => issue.code === "AMBIGUOUS_SOURCE_WORDING",
      ),
      true,
    );

    const acknowledged = await request(app)
      .post(`/api/contract-imports/${importId}/actions/resolve-validation`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: 3,
        path: "sourceUnit.warning",
        code: "AMBIGUOUS_SOURCE_WORDING",
        decision: "ACKNOWLEDGE",
        reason:
          "Contract owner reviewed the source wording and recorded the follow-up",
      })
      .expect(200);
    assert.equal(acknowledged.body.data.version, 4);
    assert.equal(acknowledged.body.data.validationIssues.length, 0);
    assert.equal(
      acknowledged.body.data.proposal.reviewDecisions[0].decision,
      "ACKNOWLEDGE",
    );
  });

  test("bulk-accepts plans with the contract creator as default owner", async () => {
    const importId = `import-bulk-plan-${Date.now()}`;
    createdIds.add(importId);
    await db.collection("contractImports").insertOne({
      _id: importId,
      name: "Bulk plan review",
      state: "PM_REVIEW",
      version: 3,
      ownerId: "usr-maya",
      createdBy: "usr-maya",
      approvals: {},
      proposal: {
        project: {
          startDate: { value: "2025-04-01" },
          endDate: { value: "2026-03-31" },
        },
        planItems: [
          {
            id: "plan-bulk-one",
            name: "Mobilisation",
            startDate: "2025-04-01",
            endDate: "2025-04-30",
            dateBasis: "PROPOSED_WINDOW",
            reviewStatus: "REVIEW_REQUIRED",
            ownerId: null,
            dependencyIds: [],
            sourceRefs: [],
          },
          {
            id: "plan-bulk-two",
            name: "Delivery",
            startDate: "2025-05-01",
            endDate: "2026-03-01",
            dateBasis: "PROPOSED_WINDOW",
            reviewStatus: "REVIEW_REQUIRED",
            ownerId: "usr-edwin",
            dependencyIds: ["plan-bulk-precondition"],
            sourceRefs: [],
          },
          {
            id: "plan-bulk-precondition",
            name: "Prepare platform before delivery",
            workstream: "Mobilisation",
            startDate: null,
            endDate: null,
            dateBasis: "HUMAN_REQUIRED",
            reviewStatus: "REVIEW_REQUIRED",
            ownerId: null,
            dependencyIds: [],
            sourceRefs: [],
          },
        ],
      },
      validationIssues: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await request(app)
      .post(`/api/contract-imports/${importId}/actions/accept-all-plans`)
      .set(as("usr-hannah"))
      .send({ expectedVersion: 3 })
      .expect(403);

    const accepted = await request(app)
      .post(`/api/contract-imports/${importId}/actions/accept-all-plans`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: 3,
        reason: "Contract owner accepted the complete delivery plan",
      })
      .expect(200);

    assert.equal(accepted.body.meta.acceptedCount, 3);
    assert.equal(accepted.body.meta.assignedCount, 2);
    assert.equal(accepted.body.meta.confirmedCount, 3);
    assert.equal(accepted.body.meta.unresolvedCount, 0);
    assert.equal(accepted.body.data.proposal.planItems[0].ownerId, "usr-maya");
    assert.equal(
      accepted.body.data.proposal.planItems[0].dateBasis,
      "USER_CONFIRMED",
    );
    assert.equal(accepted.body.data.proposal.planItems[1].ownerId, "usr-edwin");
    assert.equal(accepted.body.data.proposal.planItems[2].ownerId, "usr-maya");
    assert.equal(
      accepted.body.data.proposal.planItems[2].dateBasis,
      "UNSCHEDULED",
    );
    assert.equal(
      accepted.body.data.proposal.planItems[2].reviewStatus,
      "CONFIRMED",
    );

    const excluded = await request(app)
      .patch(`/api/contract-imports/${importId}/proposal`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: accepted.body.data.version,
        patch: {
          planItemResolution: {
            index: 2,
            decision: "EXCLUDED",
            name: "Prepare platform before delivery",
            workstream: "Mobilisation",
            ownerId: "usr-maya",
            startDate: "",
            endDate: "",
            dependencyIds: [],
            reviewNote: "This is a pre-project condition, not funded delivery",
          },
        },
      })
      .expect(200);

    assert.equal(
      excluded.body.data.proposal.planItems[2].reviewStatus,
      "EXCLUDED",
    );
    assert.equal(excluded.body.data.proposal.planItems[2].startDate, null);
    assert.equal(excluded.body.data.proposal.planItems[2].endDate, null);
    assert.deepEqual(
      excluded.body.data.proposal.planItems[1].dependencyIds,
      [],
    );
    assert.equal(
      excluded.body.data.validationIssues.some(
        (issue) => issue.code === "UNKNOWN_PLAN_DEPENDENCY",
      ),
      false,
    );
  });

  test("records one owner decision across matching finance discrepancies", async () => {
    const importId = `import-value-conflict-${Date.now()}`;
    const conflictNote =
      "Quarterly amounts total GBP 124,848 while the annual table states GBP 124,849";
    createdIds.add(importId);
    await db.collection("contractImports").insertOne({
      _id: importId,
      name: "Finance discrepancy",
      state: "PM_REVIEW",
      version: 2,
      ownerId: "usr-maya",
      createdBy: "usr-maya",
      approvals: {},
      proposal: {
        project: {},
        obligations: [],
        outputs: [],
        planItems: [],
        coverage: [],
        finance: null,
        targetProfile: [
          {
            id: "target-annual",
            metric: "Annual Grant Award",
            metricType: "FINANCE",
            total: 124849,
            status: "SOURCE_CONFLICT",
            reviewNote: conflictNote,
            sourceRefs: [],
          },
          {
            id: "target-quarterly",
            metric: "Available Grant",
            metricType: "FINANCE",
            total: 124848,
            status: "SOURCE_CONFLICT",
            reviewNote: conflictNote,
            sourceRefs: [],
          },
        ],
      },
      validationIssues: [
        {
          code: "SOURCE_VALUE_CONFLICT",
          severity: "BLOCKER",
          path: "targetProfile.0",
          message: conflictNote,
        },
        {
          code: "SOURCE_VALUE_CONFLICT",
          severity: "BLOCKER",
          path: "targetProfile.1",
          message: conflictNote,
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const resolved = await request(app)
      .post(`/api/contract-imports/${importId}/actions/resolve-validation`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: 2,
        path: "targetProfile.0",
        decision: "ACCEPT_DISCREPANCY",
        reason:
          "Keep both cited values and carry the one pound difference into finance review",
      })
      .expect(200);

    assert.equal(resolved.body.meta.remainingBlockerCount, 0);
    assert.deepEqual(
      resolved.body.data.proposal.targetProfile.map((target) => target.status),
      ["HUMAN_CONFIRMED", "HUMAN_CONFIRMED"],
    );
    assert.deepEqual(
      resolved.body.data.proposal.targetProfile.map(
        (target) => target.resolutionDecision,
      ),
      ["ACCEPT_DISCREPANCY", "ACCEPT_DISCREPANCY"],
    );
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
    assert.equal(created.body.data.ownerId, "usr-maya");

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
    assert.equal(
      started.body.data.proposal.planItems.every(
        (item) => item.ownerId === "usr-maya",
      ),
      true,
    );
    const canonicalSpec = await db
      .collection("contractProjectSpecs")
      .findOne({ importId, proposalVersion: started.body.data.version });
    assert.equal(canonicalSpec.schemaVersion, "contract-project-spec-v1");
    assert.equal(canonicalSpec.importId, importId);
    assert.equal(canonicalSpec.review.verdict, "NOT_RUN");
    assert.equal(started.body.data.canonicalSpecId, canonicalSpec._id);

    const correctedReportingLine = await request(app)
      .patch(`/api/contract-imports/${importId}/proposal`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: started.body.data.version,
        patch: {
          project: {
            reportingToId: {
              ...started.body.data.proposal.project.reportingToId,
              value: "usr-hannah",
              status: "EXPLICIT",
              resolution: null,
              reviewNote: "Corrected by the contract owner",
            },
          },
        },
      })
      .expect(200);
    assert.equal(
      correctedReportingLine.body.data.proposal.project.reportingToId.value,
      "usr-hannah",
    );

    const linkedOutput = await request(app)
      .patch(`/api/contract-imports/${importId}/proposal`)
      .set(as("usr-maya"))
      .send({
        expectedVersion: correctedReportingLine.body.data.version,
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
      .post(`/api/contract-imports/${importId}/actions/approve-and-create`)
      .set(as("usr-maya"))
      .send({ expectedVersion: started.body.data.version })
      .expect(409);

    await request(app)
      .post(`/api/contract-imports/${importId}/actions/approve-and-create`)
      .set(as("usr-hannah"))
      .send({ expectedVersion: reviewedCoverage.body.data.version })
      .expect(403);

    const ownerApproval = await request(app)
      .post(`/api/contract-imports/${importId}/actions/approve-and-create`)
      .set(as("usr-maya"))
      .send({ expectedVersion: reviewedCoverage.body.data.version })
      .expect(200);
    assert.equal(ownerApproval.body.data.state, "ACTIVE");
    assert.equal(ownerApproval.body.data.reviewMode, "OWNER_LED");
    assert.equal(
      ownerApproval.body.data.approvals.operational.actorId,
      "usr-maya",
    );
    assert.equal(ownerApproval.body.data.approvals.impact.actorId, "usr-maya");
    assert.ok(ownerApproval.body.data.projectId);
    createdIds.add(ownerApproval.body.data.projectId);

    const oversightView = await request(app)
      .get(`/api/contract-imports/${importId}`)
      .set(as("usr-hannah"))
      .expect(200);
    assert.equal(oversightView.body.data.state, "ACTIVE");

    const ownerAudit = await db.collection("auditEvents").findOne({
      action: "contract.approve.owner",
      resourceId: importId,
    });
    assert.equal(ownerAudit.actorId, "usr-maya");
    assert.deepEqual(ownerAudit.details.reviewScopes, [
      "operational",
      "impact",
    ]);

    const project = await db.collection("projects").findOne({
      _id: ownerApproval.body.data.projectId,
    });
    assert.equal(project.name, "Founder Growth Programme");
    assert.equal(project.health, "Watch");
    assert.equal(project.planHealth, "Watch");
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
