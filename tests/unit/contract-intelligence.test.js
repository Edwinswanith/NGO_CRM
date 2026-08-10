import { describe, expect, it } from "vitest";
import {
  applyProposalCorrection,
  approveImportStage,
  buildCompositeConfidence,
  buildContractProposal,
  getApprovalBlockers,
  orderDocumentPackage,
} from "../../server/contract-intelligence.mjs";
import { validateProductionEnvironment } from "../../server/environment.mjs";

const sourceRef = {
  assetId: "asset-contract",
  locatorType: "pdf_page",
  page: 14,
  section: "Delivery requirements",
  range: null,
  excerpt: "Deliver ten founder support events during the programme.",
  excerptHash: "sha256-source",
};

describe("contract intelligence safeguards", () => {
  it("fails production startup when the Entra browser configuration is incomplete", () => {
    const keys = [
      "NODE_ENV",
      "MONGODB_URI",
      "ENABLE_ENTRA_AUTH",
      "ENABLE_DEMO_PERSONAS",
      "ENTRA_TENANT_ID",
      "ENTRA_API_AUDIENCE",
      "VITE_ENTRA_CLIENT_ID",
      "VITE_ENTRA_TENANT_ID",
      "VITE_ENTRA_API_SCOPE",
    ];
    const previous = Object.fromEntries(
      keys.map((key) => [key, process.env[key]]),
    );
    try {
      Object.assign(process.env, {
        NODE_ENV: "production",
        MONGODB_URI: "mongodb://configured",
        ENABLE_ENTRA_AUTH: "true",
        ENABLE_DEMO_PERSONAS: "false",
        ENTRA_TENANT_ID: "tenant-id",
        ENTRA_API_AUDIENCE: "api://connected-growth-crm",
      });
      delete process.env.VITE_ENTRA_CLIENT_ID;
      delete process.env.VITE_ENTRA_TENANT_ID;
      delete process.env.VITE_ENTRA_API_SCOPE;
      expect(() => validateProductionEnvironment()).toThrow(
        /VITE_ENTRA_CLIENT_ID.*VITE_ENTRA_TENANT_ID.*VITE_ENTRA_API_SCOPE/,
      );
    } finally {
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  it("requires complete R2 credentials whenever R2 is the production asset store", () => {
    const keys = [
      "NODE_ENV",
      "MONGODB_URI",
      "CONTRACT_ASSET_STORE",
      "CONTRACT_PROCESSOR",
      "ENABLE_PRODUCTION_DEMO",
      "ENABLE_ENTRA_AUTH",
      "ENABLE_DEMO_PERSONAS",
      "R2_ENDPOINT",
      "R2_BUCKET",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
    ];
    const previous = Object.fromEntries(
      keys.map((key) => [key, process.env[key]]),
    );
    try {
      Object.assign(process.env, {
        NODE_ENV: "production",
        MONGODB_URI: "mongodb://configured",
        CONTRACT_ASSET_STORE: "r2",
        CONTRACT_PROCESSOR: "disabled",
        ENABLE_PRODUCTION_DEMO: "true",
        ENABLE_ENTRA_AUTH: "false",
        ENABLE_DEMO_PERSONAS: "true",
        R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
        R2_BUCKET: "private-bucket",
        R2_ACCESS_KEY_ID: "configured-access-key",
      });
      delete process.env.R2_SECRET_ACCESS_KEY;
      expect(() => validateProductionEnvironment()).toThrow(
        /R2_SECRET_ACCESS_KEY/,
      );
      process.env.R2_SECRET_ACCESS_KEY = "configured-secret";
      expect(() => validateProductionEnvironment()).not.toThrow();
    } finally {
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  it("orders authoritative documents ahead of applications and templates", () => {
    const ordered = orderDocumentPackage([
      { id: "application", documentType: "APPLICATION" },
      { id: "template", documentType: "REPORTING_TEMPLATE" },
      { id: "variation", documentType: "SIGNED_VARIATION" },
      { id: "contract", documentType: "EXECUTED_CONTRACT" },
    ]);

    expect(ordered.map((item) => item.id)).toEqual([
      "contract",
      "variation",
      "application",
      "template",
    ]);
  });

  it("does not award high confidence without a source and pass agreement", () => {
    expect(
      buildCompositeConfidence({
        modelConfidence: 0.99,
        hasSource: false,
        passesAgree: true,
        deterministicValid: true,
      }),
    ).toBeLessThan(0.85);
    expect(
      buildCompositeConfidence({
        modelConfidence: 0.92,
        hasSource: true,
        passesAgree: true,
        deterministicValid: true,
      }),
    ).toBeGreaterThanOrEqual(0.85);
  });

  it("creates an event commitment without fabricating ten event records", () => {
    const proposal = buildContractProposal({
      project: {
        name: "Founder Growth Programme",
        type: "Business support",
        startDate: "2026-04-01",
        endDate: "2027-03-31",
        description: "A year-long founder support programme.",
      },
      obligations: [
        {
          type: "EVENT",
          title: "Founder support events",
          target: { value: 10, unit: "events" },
          sourceRefs: [sourceRef],
        },
      ],
    });

    expect(proposal.eventCommitments).toHaveLength(1);
    expect(proposal.eventCommitments[0].targetCount).toBe(10);
    expect(proposal.events).toHaveLength(0);
    expect(
      proposal.planItems.some(
        (item) =>
          item.kind === "Workstream" &&
          item.linkedRecordType === "eventCommitment",
      ),
    ).toBe(true);
  });

  it("creates a linked Gantt milestone only for an explicitly dated event", () => {
    const proposal = buildContractProposal({
      project: {
        name: "Founder Growth Programme",
        startDate: "2026-04-01",
        endDate: "2027-03-31",
        managerId: "usr-maya",
      },
      obligations: [
        {
          type: "EVENT",
          title: "Founder events",
          target: { value: 10, unit: "events" },
          scheduledEvents: [
            {
              name: "Founder forum",
              startDate: "2026-09-15",
              endDate: "2026-09-15",
            },
          ],
          sourceRefs: [sourceRef],
        },
      ],
    });

    expect(proposal.events).toHaveLength(1);
    expect(
      proposal.planItems.find(
        (item) =>
          item.linkedRecordType === "event" &&
          item.linkedRecordId === proposal.events[0].id,
      ),
    ).toMatchObject({ kind: "Milestone", dateBasis: "EXACT" });
  });

  it("requires current-version approvals from two different people", () => {
    const base = {
      state: "PM_REVIEW",
      version: 3,
      approvals: {},
    };
    const operational = approveImportStage(base, {
      stage: "operational",
      actor: { _id: "usr-maya", role: "programme_manager" },
      expectedVersion: 3,
    });
    expect(operational.state).toBe("IMPACT_REVIEW");
    expect(() =>
      approveImportStage(operational, {
        stage: "impact",
        actor: { _id: "usr-maya", role: "impact_officer" },
        expectedVersion: 3,
      }),
    ).toThrow(/different person/i);
    const approved = approveImportStage(operational, {
      stage: "impact",
      actor: { _id: "usr-hannah", role: "impact_officer" },
      expectedVersion: 3,
    });
    expect(approved.state).toBe("APPROVED");
  });

  it("requires an auditable reason when an administrator performs both approvals", () => {
    const operational = approveImportStage(
      { state: "PM_REVIEW", version: 7, approvals: {} },
      {
        stage: "operational",
        actor: { _id: "usr-sam", role: "platform_admin" },
        expectedVersion: 7,
      },
    );

    expect(() =>
      approveImportStage(operational, {
        stage: "impact",
        actor: { _id: "usr-sam", role: "platform_admin" },
        expectedVersion: 7,
      }),
    ).toThrow(/requires a reason/i);

    const approved = approveImportStage(operational, {
      stage: "impact",
      actor: { _id: "usr-sam", role: "platform_admin" },
      expectedVersion: 7,
      overrideReason: "Emergency continuity approval after documented absence",
    });
    expect(approved.approvals.impact.override).toBe(true);
    expect(approved.approvals.impact.overrideReason).toMatch(/continuity/i);
  });

  it("invalidates approvals whenever a proposal is corrected", () => {
    const corrected = applyProposalCorrection(
      {
        state: "APPROVED",
        version: 4,
        approvals: {
          operational: { actorId: "usr-maya", version: 4 },
          impact: { actorId: "usr-hannah", version: 4 },
        },
      },
      { project: { name: "Corrected name" } },
      "usr-maya",
      4,
    );

    expect(corrected.version).toBe(5);
    expect(corrected.state).toBe("PM_REVIEW");
    expect(corrected.approvals).toEqual({});
  });

  it("turns unresolved fields and clause coverage into approval blockers", () => {
    const proposal = buildContractProposal({
      project: {
        name: "Founder Growth Programme",
        type: "Business support",
        startDate: "2026-04-01",
        endDate: "2027-03-31",
        description: "Founder support",
        leadId: "usr-maya",
        managerId: "usr-maya",
        reportingToId: "usr-hannah",
      },
      obligations: [
        { type: "DELIVERABLE", title: "Unlinked delivery obligation" },
      ],
    });
    proposal.project.managerId.status = "CONFLICT";

    expect(getApprovalBlockers(proposal, "operational")).toContain(
      "Resolve project field: managerId",
    );
    expect(getApprovalBlockers(proposal, "impact")).toEqual(
      expect.arrayContaining([
        "Complete the contract clause coverage audit",
        "Link a source to obligation: Unlinked delivery obligation",
      ]),
    );
    expect(
      getApprovalBlockers(proposal, "operational", [
        { code: "UNCLASSIFIED_SOURCE_ASSET", severity: "BLOCKER" },
      ]),
    ).toContain("Resolve extraction issue: UNCLASSIFIED_SOURCE_ASSET");
  });

  it("requires a finance source only when finance terms were actually extracted", () => {
    const base = {
      coverage: [
        {
          clause: "Delivery",
          status: "EXTRACTED",
          sourceRefs: [sourceRef],
        },
      ],
      obligations: [],
      outputs: [],
    };

    expect(
      getApprovalBlockers(
        {
          ...base,
          finance: {
            currency: "GBP",
            contractValue: null,
            approvedBudget: null,
            sourceRefs: [],
          },
        },
        "impact",
      ),
    ).not.toContain("Link a source to the proposed finance terms");
    expect(
      getApprovalBlockers(
        {
          ...base,
          finance: {
            currency: "GBP",
            contractValue: 125000,
            approvedBudget: null,
            sourceRefs: [],
          },
        },
        "impact",
      ),
    ).toContain("Link a source to the proposed finance terms");
  });
});
