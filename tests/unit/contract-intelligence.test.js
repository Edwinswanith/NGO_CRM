import { describe, expect, it } from "vitest";
import {
  applyProposalCorrection,
  acceptAllPlanItems,
  approveImportAsOwner,
  approveImportStage,
  buildCompositeConfidence,
  buildContractProposal,
  confirmDatedPlanItems,
  detachExcludedPlanDependencies,
  getApprovalBlockers,
  planItemRequiresReview,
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

  it("keeps compliance obligations out of a source-backed operational plan", () => {
    const proposal = buildContractProposal({
      project: {
        name: "Supporting Local Businesses",
        startDate: "2025-04-01",
        endDate: "2026-03-31",
        managerId: "usr-maya",
      },
      obligations: [
        {
          type: "COMPLIANCE",
          title: "Compliance with relevant legislation",
          sourceRefs: [sourceRef],
        },
      ],
      operationalActivities: [
        {
          activityKey: "retain-financial-records",
          title: "Keep financial records and accounts for 7 years",
          workstream: "Governance",
          description: "Make the records available for audit.",
          kind: "RECURRING_PROCESS",
          timingBasis: "PROPOSED_WINDOW",
          startDate: "2025-04-01",
          endDate: "2033-03-31",
          sourceRefs: [sourceRef],
        },
        {
          activityKey: "beneficiary-diagnostic",
          title: "Complete beneficiary diagnostic",
          workstream: "Business diagnostic",
          description: "Assess each business and route it to suitable support.",
          kind: "ACTIVITY",
          ownerRole: "Innovation Adviser",
          startDate: "2025-04-01",
          endDate: "2025-06-30",
          timingBasis: "PROPOSED_WINDOW",
          timingRationale:
            "The source places diagnostics before tailored support; dates are a planning proposal.",
          dependsOnKeys: [],
          deliverables: ["Completed diagnostic"],
          kpis: [],
          evidenceRequirements: ["Enrolment form", "CRM record"],
          confidence: 0.88,
          sourceRefs: [sourceRef],
        },
      ],
    });

    expect(proposal.obligations[0].title).toMatch(/legislation/i);
    expect(proposal.planItems).toHaveLength(1);
    expect(proposal.planItems[0]).toMatchObject({
      name: "Complete beneficiary diagnostic",
      workstream: "Business diagnostic",
      ownerRole: "Innovation Adviser",
      dateBasis: "HUMAN_REQUIRED",
      reviewStatus: "REVIEW_REQUIRED",
    });
  });

  it("resolves operational dependencies by activity key", () => {
    const proposal = buildContractProposal({
      project: { managerId: "usr-maya" },
      operationalActivities: [
        {
          activityKey: "mobilise",
          title: "Mobilise delivery team",
          workstream: "Mobilisation",
          kind: "ACTIVITY",
          timingBasis: "EXACT_DATE",
          startDate: "2025-04-01",
          endDate: "2025-04-07",
          sourceRefs: [sourceRef],
        },
        {
          activityKey: "onboard",
          title: "Onboard beneficiaries",
          workstream: "Recruitment",
          kind: "ACTIVITY",
          timingBasis: "SOURCE_RELATIVE",
          startDate: "2025-04-08",
          endDate: "2025-05-31",
          dependsOnKeys: ["mobilise"],
          sourceRefs: [sourceRef],
        },
      ],
    });
    expect(proposal.planItems[1].dependencyIds).toEqual([
      proposal.planItems[0].id,
    ]);
  });

  it("does not turn model-supplied dates into a bar when timing needs human input", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "business-support",
          title: "Deliver business support",
          workstream: "Delivery",
          kind: "ACTIVITY",
          timingBasis: "HUMAN_REQUIRED",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
          timingRationale: "The source does not state delivery dates.",
          sourceRefs: [sourceRef],
        },
      ],
    });

    expect(proposal.planItems[0]).toMatchObject({
      startDate: null,
      endDate: null,
      dateBasis: "HUMAN_REQUIRED",
      reviewStatus: "REVIEW_REQUIRED",
    });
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

  it("lets the accountable contract owner approve both review scopes in one decision", () => {
    const approved = approveImportAsOwner(
      {
        state: "PM_REVIEW",
        version: 5,
        ownerId: "usr-maya",
        createdBy: "usr-maya",
        approvals: {},
      },
      {
        actor: { _id: "usr-maya", role: "programme_manager" },
        expectedVersion: 5,
      },
    );

    expect(approved.state).toBe("APPROVED");
    expect(approved.reviewMode).toBe("OWNER_LED");
    expect(approved.approvals.owner).toMatchObject({
      actorId: "usr-maya",
      version: 5,
      reviewScopes: ["operational", "impact"],
    });
    expect(approved.approvals.operational.actorId).toBe("usr-maya");
    expect(approved.approvals.impact.actorId).toBe("usr-maya");
  });

  it("does not let another user use the owner approval decision", () => {
    expect(() =>
      approveImportAsOwner(
        {
          state: "PM_REVIEW",
          version: 5,
          ownerId: "usr-maya",
          createdBy: "usr-maya",
          approvals: {},
        },
        {
          actor: { _id: "usr-hannah", role: "impact_officer" },
          expectedVersion: 5,
        },
      ),
    ).toThrow(/contract owner/i);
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

  it("requires one accountable manager but allows optional lead and reporting mappings", () => {
    const proposal = buildContractProposal({
      project: {
        name: "Founder Growth Programme",
        type: "Business support",
        startDate: "2026-04-01",
        endDate: "2027-03-31",
        description: "Founder support",
        managerId: "usr-maya",
      },
    });

    const blockers = getApprovalBlockers(proposal, "operational");
    expect(blockers).not.toContain("Resolve project field: leadId");
    expect(blockers).not.toContain("Resolve project field: reportingToId");

    proposal.project.managerId.value = null;
    proposal.project.managerId.status = "MISSING";
    expect(getApprovalBlockers(proposal, "operational")).toContain(
      "Resolve project field: managerId",
    );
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

  it("ignores a persisted finance citation blocker when no finance term exists", () => {
    const proposal = {
      project: {},
      planItems: [],
      coverage: [],
      obligations: [],
      outputs: [],
      finance: {
        currency: "£",
        contractValue: null,
        approvedBudget: null,
        matchFunding: null,
        sourceRefs: [],
      },
    };
    const staleIssue = {
      code: "MISSING_SOURCE_REFERENCE",
      severity: "BLOCKER",
      path: "finance",
    };

    expect(
      getApprovalBlockers(proposal, "operational", [staleIssue]),
    ).not.toContain("Resolve extraction issue: MISSING_SOURCE_REFERENCE");
    expect(
      getApprovalBlockers(
        {
          ...proposal,
          finance: { ...proposal.finance, contractValue: 125000 },
        },
        "operational",
        [staleIssue],
      ),
    ).toContain("Resolve extraction issue: MISSING_SOURCE_REFERENCE");
  });

  it("treats undated legacy plan rows as requiring review", () => {
    expect(
      planItemRequiresReview({
        name: "Legacy delivery activity",
        startDate: null,
        endDate: null,
      }),
    ).toBe(true);
    expect(
      planItemRequiresReview({
        name: "Source-backed milestone",
        startDate: "2025-04-01",
        endDate: "2025-04-01",
        dateBasis: "EXACT",
        reviewStatus: "NOT_REQUIRED",
      }),
    ).toBe(false);
    expect(
      planItemRequiresReview({
        name: "Accepted unscheduled activity",
        startDate: null,
        endDate: null,
        dateBasis: "UNSCHEDULED",
        reviewStatus: "CONFIRMED",
      }),
    ).toBe(false);
    expect(
      planItemRequiresReview({
        name: "Excluded clause",
        startDate: null,
        endDate: null,
        reviewStatus: "EXCLUDED",
      }),
    ).toBe(false);
  });

  it("keeps application administration out of the delivery plan", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "submit-application",
          title: "Submit grant application",
          workstream: "Application",
          planDisposition: "EXCLUDE_APPLICATION_ADMIN",
          timingBasis: "EXACT_DATE",
          startDate: "2025-02-02",
          endDate: "2025-02-02",
        },
        {
          activityKey: "business-support",
          title: "Deliver business support",
          workstream: "Delivery",
          planDisposition: "INCLUDE",
          timingBasis: "PROPOSED_WINDOW",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
        },
      ],
    });

    expect(proposal.planItems.map((item) => item.name)).toEqual([
      "Deliver business support",
    ]);
  });

  it("preserves source roles without inventing a named task assignee", () => {
    const proposal = buildContractProposal({
      project: {
        managerId: "usr-edwin",
        startDate: "2025-04-01",
        endDate: "2026-03-31",
      },
      operationalActivities: [
        {
          activityKey: "monthly-monitoring",
          title: "Run monthly monitoring cycle",
          workstream: "Monitoring and Reporting",
          phase: "Monitoring, Evaluation and Reporting",
          deliveryStream: "SHARED",
          planDisposition: "INCLUDE",
          kind: "RECURRING_PROCESS",
          ownerRole: "Innovation Adviser 1 / Project Manager",
          plannedInstances: 12,
          recurrence: "Monthly",
          dependencyBasis: "PLANNING_ASSUMPTION",
          dependencyRationale:
            "Monitoring follows the start of participant delivery.",
          timingBasis: "PROPOSED_WINDOW",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
        },
      ],
    });

    expect(proposal.planItems[0]).toMatchObject({
      kind: "Recurring process",
      ownerId: null,
      ownerRole: "Innovation Adviser 1 / Project Manager",
      phase: "Monitoring, Evaluation and Reporting",
      deliveryStream: "SHARED",
      plannedInstances: 12,
      recurrence: "Monthly",
      dependencyBasis: "PLANNING_ASSUMPTION",
    });
  });

  it("recovers explicit repeated-delivery counts from cited source text", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "peer-networks",
          title: "Facilitate Peer Networks",
          workstream: "Lot 1 Delivery",
          planDisposition: "INCLUDE",
          kind: "ACTIVITY",
          plannedInstances: null,
          recurrence: null,
          timingBasis: "PROPOSED_WINDOW",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
          sourceRefs: [
            {
              ...sourceRef,
              excerpt: "Delivery as high impact group sessions, (2 hours x 9).",
            },
          ],
        },
        {
          activityKey: "accelerators",
          title: "Deliver Innovation Accelerator",
          workstream: "Lot 3 Delivery",
          planDisposition: "INCLUDE",
          kind: "ACTIVITY",
          plannedInstances: null,
          recurrence: null,
          timingBasis: "PROPOSED_WINDOW",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
          sourceRefs: [
            {
              ...sourceRef,
              excerpt: "3 Accelerators will be carried out during the project.",
            },
          ],
        },
      ],
    });

    expect(proposal.planItems[0]).toMatchObject({
      kind: "Recurring process",
      plannedInstances: 9,
      recurrence: "9 sessions",
    });
    expect(proposal.planItems[1]).toMatchObject({
      kind: "Recurring process",
      plannedInstances: 3,
      recurrence: "3 cohorts",
    });
  });

  it("labels model-supplied repeated counts with their delivery pattern", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "peer-networks",
          title: "Facilitate Peer Networks",
          workstream: "Lot 1 Delivery",
          kind: "ACTIVITY",
          plannedInstances: 9,
          recurrence: null,
          timingBasis: "PROPOSED_WINDOW",
          sourceRefs: [sourceRef],
        },
        {
          activityKey: "accelerators",
          title: "Deliver Innovation Accelerators",
          workstream: "Lot 3 Delivery",
          kind: "ACTIVITY",
          plannedInstances: 3,
          recurrence: null,
          timingBasis: "PROPOSED_WINDOW",
          sourceRefs: [sourceRef],
        },
      ],
    });

    expect(proposal.planItems[0].recurrence).toBe("9 sessions");
    expect(proposal.planItems[1].recurrence).toBe("3 cohorts");
  });

  it("drops activities supported only by staffing-role evidence", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "manage-events",
          title: "Day-to-Day Management of Events Programme",
          workstream: "Governance",
          kind: "RECURRING_PROCESS",
          timingBasis: "PROPOSED_WINDOW",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
          sourceRefs: [
            {
              ...sourceRef,
              contextType: "STAFFING_ROLES",
              excerpt: "Day to day management of the events programme",
            },
          ],
        },
      ],
    });

    expect(proposal.planItems).toEqual([]);
  });

  it("does not invent a closure dependency from project-management convention", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "final-review",
          title: "Final Project Review",
          workstream: "Project Management",
          phase: "Closure",
          kind: "ACTIVITY",
          timingBasis: "PROPOSED_WINDOW",
          startDate: "2026-03-01",
          endDate: "2026-03-30",
          sourceRefs: [sourceRef],
        },
        {
          activityKey: "project-completion",
          title: "Project Completion and Cost Defrayal",
          workstream: "Project Management",
          phase: "Closure",
          kind: "MILESTONE",
          timingBasis: "EXACT_DATE",
          startDate: "2026-03-31",
          endDate: "2026-03-31",
          sourceRefs: [sourceRef],
        },
      ],
    });

    const review = proposal.planItems.find((item) =>
      /final project review/i.test(item.name),
    );
    const completion = proposal.planItems.find((item) =>
      /completion and cost defrayal/i.test(item.name),
    );
    expect(review).toBeDefined();
    expect(completion.dependencyIds).not.toContain(review.id);
  });

  it("downgrades a full-project activity span when the activity citation has no dates", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "mentoring",
          title: "Deliver mentoring support",
          workstream: "Business support",
          kind: "RECURRING_PROCESS",
          timingBasis: "EXACT_DATE",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
          timingRationale: "Use the overall supported project period.",
          sourceRefs: [
            {
              ...sourceRef,
              excerpt:
                "Provide tailored mentoring support to eligible businesses.",
            },
          ],
        },
      ],
    });

    expect(proposal.planItems[0]).toMatchObject({
      startDate: "2025-04-01",
      endDate: "2026-03-31",
      dateBasis: "PROJECT_PERIOD_DERIVED",
      assertionType: "DERIVED",
      reviewStatus: "REVIEW_REQUIRED",
    });
  });

  it("preserves exact activity dates only when its own citation states them", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "delivery-window",
          title: "Deliver business support",
          workstream: "Business support",
          kind: "ACTIVITY",
          timingBasis: "EXACT_DATE",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
          sourceRefs: [
            {
              ...sourceRef,
              excerpt:
                "Business support will be delivered from 1 April 2025 to 31 March 2026.",
            },
          ],
        },
      ],
    });

    expect(proposal.planItems[0]).toMatchObject({
      dateBasis: "EXACT",
      assertionType: "EXPLICIT",
      reviewStatus: "NOT_REQUIRED",
    });
  });

  it("removes unsupported activity dates that are not project boundaries", () => {
    const proposal = buildContractProposal({
      project: { startDate: "2025-04-01", endDate: "2026-03-31" },
      operationalActivities: [
        {
          activityKey: "unsupported-window",
          title: "Deliver specialist workshops",
          workstream: "Business support",
          kind: "ACTIVITY",
          timingBasis: "EXACT_DATE",
          startDate: "2025-07-01",
          endDate: "2025-09-30",
          sourceRefs: [
            {
              ...sourceRef,
              excerpt: "Deliver specialist workshops to eligible businesses.",
            },
          ],
        },
      ],
    });

    expect(proposal.planItems[0]).toMatchObject({
      startDate: null,
      endDate: null,
      dateBasis: "HUMAN_REQUIRED",
      assertionType: "PLANNING_ASSUMPTION",
      reviewStatus: "REVIEW_REQUIRED",
    });
  });

  it("bulk-confirms only dated plan assumptions", () => {
    const reviewedAt = new Date("2026-08-12T12:00:00.000Z");
    const result = confirmDatedPlanItems(
      [
        {
          id: "dated",
          startDate: "2025-04-01",
          endDate: "2025-04-30",
          dateBasis: "PROPOSED_WINDOW",
          reviewStatus: "REVIEW_REQUIRED",
        },
        {
          id: "undated",
          startDate: null,
          endDate: null,
          dateBasis: "HUMAN_REQUIRED",
          reviewStatus: "REVIEW_REQUIRED",
        },
        {
          id: "exact",
          startDate: "2026-03-31",
          endDate: "2026-03-31",
          dateBasis: "EXACT",
          reviewStatus: "NOT_REQUIRED",
        },
      ],
      { _id: "usr-maya", name: "Maya Patel" },
      reviewedAt,
    );

    expect(result.confirmedCount).toBe(1);
    expect(result.planItems[0]).toMatchObject({
      dateBasis: "USER_CONFIRMED",
      reviewStatus: "CONFIRMED",
      reviewedBy: "usr-maya",
      reviewedAt,
    });
    expect(result.planItems[1].reviewStatus).toBe("REVIEW_REQUIRED");
    expect(result.planItems[2].dateBasis).toBe("EXACT");
  });

  it("accepts proposed dates and preserves undated plans as explicit unscheduled work", () => {
    const reviewedAt = new Date("2026-08-17T09:00:00.000Z");
    const result = acceptAllPlanItems(
      [
        {
          id: "dated",
          startDate: "2025-04-01",
          endDate: "2025-04-30",
          dateBasis: "PROPOSED_WINDOW",
          reviewStatus: "REVIEW_REQUIRED",
          ownerId: null,
        },
        {
          id: "already-assigned",
          startDate: "2025-05-01",
          endDate: "2025-05-31",
          dateBasis: "USER_CONFIRMED",
          reviewStatus: "CONFIRMED",
          ownerId: "usr-edwin",
        },
        {
          id: "undated",
          startDate: null,
          endDate: null,
          dateBasis: "HUMAN_REQUIRED",
          reviewStatus: "REVIEW_REQUIRED",
          ownerId: null,
        },
        {
          id: "excluded",
          startDate: null,
          endDate: null,
          reviewStatus: "EXCLUDED",
          ownerId: null,
        },
      ],
      { _id: "usr-maya", name: "Maya Patel" },
      reviewedAt,
    );

    expect(result).toMatchObject({
      acceptedCount: 3,
      assignedCount: 2,
      confirmedCount: 3,
      unresolvedCount: 0,
    });
    expect(result.planItems[0]).toMatchObject({
      ownerId: "usr-maya",
      dateBasis: "USER_CONFIRMED",
      reviewStatus: "CONFIRMED",
      reviewedBy: "usr-maya",
      reviewedAt,
    });
    expect(result.planItems[1].ownerId).toBe("usr-edwin");
    expect(result.planItems[2]).toMatchObject({
      ownerId: "usr-maya",
      dateBasis: "UNSCHEDULED",
      reviewStatus: "CONFIRMED",
    });
    expect(result.planItems[3].ownerId).toBeNull();
  });

  it("removes an excluded plan item from every dependent activity", () => {
    const result = detachExcludedPlanDependencies(
      [
        { id: "precondition", dependencyIds: [] },
        { id: "delivery", dependencyIds: ["precondition"] },
        { id: "reporting", dependencyIds: ["delivery", "precondition"] },
      ],
      "precondition",
    );

    expect(result.detachedDependencyCount).toBe(2);
    expect(result.planItems).toEqual([
      { id: "precondition", dependencyIds: [] },
      { id: "delivery", dependencyIds: [] },
      { id: "reporting", dependencyIds: ["delivery"] },
    ]);
  });
});
