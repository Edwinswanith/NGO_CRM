import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  contractAssetStore,
  contractIntelligenceEnabled,
  contractProcessor,
} from "../../server/contract-runtime.mjs";
import {
  batchSourceUnits,
  buildSourceManifest,
  routeSourceUnits,
} from "../../server/contract-source-manifest.mjs";
import {
  buildHumanQuestions,
  buildContractControls,
  buildDeterministicContractControls,
  buildQuarterlyTargetProfile,
  createProcessingRun,
  detectSourceWordingIssues,
  extractDeterministicProjectFacts,
  mergePlanningUpgrade,
  reconcileSpecialistResults,
  resolveProjectFacts,
  validateOperationalPlan,
  verifySourceBackedProposal,
} from "../../server/contract-agent-pipeline.mjs";
import {
  runGeminiPlanningSynthesis,
  runGeminiSpecialists,
} from "../../server/gemini-specialist-agents.mjs";

const environmentKeys = [
  "CONTRACT_ASSET_STORE",
  "CONTRACT_PROCESSOR",
  "CONTRACT_STORAGE",
  "ENABLE_CONTRACT_AGENT",
  "GEMINI_JSON_RETRY_ATTEMPTS",
];
const previousEnvironment = Object.fromEntries(
  environmentKeys.map((key) => [key, process.env[key]]),
);

afterEach(() => {
  for (const key of environmentKeys) {
    if (previousEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnvironment[key];
  }
});

const asset = (id, name, mimeType) => ({
  _id: id,
  name,
  mimeType,
  checksum: `checksum-${id}`,
});

describe("contract processing runtime", () => {
  it("allows local asset storage with the real Gemini processor", () => {
    process.env.CONTRACT_ASSET_STORE = "local";
    process.env.CONTRACT_PROCESSOR = "gemini";
    process.env.ENABLE_CONTRACT_AGENT = "false";

    expect(contractAssetStore()).toBe("local");
    expect(contractProcessor()).toBe("gemini");
    expect(contractIntelligenceEnabled()).toBe(true);
  });

  it("retains the legacy local setting as an explicit fixture fallback", () => {
    delete process.env.CONTRACT_ASSET_STORE;
    delete process.env.CONTRACT_PROCESSOR;
    process.env.CONTRACT_STORAGE = "local";

    expect(contractAssetStore()).toBe("local");
    expect(contractProcessor()).toBe("fixture");
  });
});

describe("source manifest completeness", () => {
  const assets = [
    asset("asset-pdf", "agreement.pdf", "application/pdf"),
    asset(
      "asset-docx",
      "schedule.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    asset(
      "asset-xlsx",
      "budget.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
  ];
  const parsed = [
    {
      assetId: "asset-pdf",
      mimeType: "application/pdf",
      pages: [
        { locatorType: "pdf_page", page: 1, text: "Grant award agreement" },
        { locatorType: "pdf_page", page: 2, text: "Deliver ten workshops" },
      ],
    },
    {
      assetId: "asset-docx",
      mimeType: assets[1].mimeType,
      blocks: [
        {
          locatorType: "paragraph",
          paragraph: 1,
          section: "Project dates",
          text: "Project start date 1 April 2026",
        },
      ],
      tables: [
        {
          locatorType: "table",
          table: 1,
          section: "Milestone schedule",
          text: "Milestone | Due date\nLaunch | 30 June 2026",
        },
      ],
    },
    {
      assetId: "asset-xlsx",
      mimeType: assets[2].mimeType,
      sheets: [
        {
          locatorType: "xlsx_range",
          sheet: "Budget",
          range: "A1:C2",
          rows: [
            { row: 1, values: ["Item", "Amount", "Currency"] },
            { row: 2, values: ["Delivery", 100000, "GBP"] },
          ],
        },
      ],
    },
  ];

  it("creates hashed units for every page, paragraph, table and workbook range", () => {
    const result = buildSourceManifest("import-complete", parsed, assets);

    expect(result.manifest.assetCount).toBe(3);
    expect(result.manifest.unitCount).toBe(5);
    expect(result.manifest.complete).toBe(true);
    expect(result.units.map((unit) => unit.locatorType)).toEqual(
      expect.arrayContaining(["pdf_page", "paragraph", "table", "xlsx_range"]),
    );
    expect(result.units.every((unit) => unit.textHash.length === 64)).toBe(
      true,
    );
  });

  it("includes embedded documents in source accounting and lineage", () => {
    const parent = assets[1];
    const child = {
      ...asset(
        "asset-docx::embedded-1",
        "schedule.docx / embedded 1.docx",
        parent.mimeType,
      ),
      parentAssetId: parent._id,
      embeddedPath: "word/embeddings/oleObject1.bin",
    };
    const parsedWithEmbedded = [
      ...parsed,
      {
        assetId: child._id,
        mimeType: child.mimeType,
        parentAssetId: parent._id,
        embeddedPath: child.embeddedPath,
        blocks: [
          {
            locatorType: "paragraph",
            paragraph: 1,
            section: "Embedded delivery plan",
            text: "Mobilise the project delivery team in April 2025.",
          },
        ],
        sourceAccounting: { complete: true },
      },
    ];

    const result = buildSourceManifest("import-embedded", parsedWithEmbedded, [
      ...assets,
      child,
    ]);

    expect(result.manifest.assetCount).toBe(4);
    expect(result.manifest.embeddedAssetCount).toBe(1);
    expect(result.manifest.complete).toBe(true);
    expect(
      result.units.find((unit) => unit.assetId === child._id),
    ).toMatchObject({
      parentAssetId: parent._id,
      embeddedPath: child.embeddedPath,
    });
  });

  it("marks a package incomplete when its parent reports an unreadable embedded object", () => {
    const incomplete = parsed.map((document) =>
      document.assetId === "asset-docx"
        ? {
            ...document,
            sourceAccounting: {
              complete: false,
              embeddedObjectCount: 2,
              parsedEmbeddedObjectCount: 1,
              unreadableEmbeddedObjectCount: 1,
            },
          }
        : document,
    );

    const result = buildSourceManifest(
      "import-incomplete-embedded",
      incomplete,
      assets,
    );

    expect(result.manifest.complete).toBe(false);
    expect(result.manifest.unreadableEmbeddedObjectCount).toBe(1);
  });

  it("routes and batches every source unit without truncation", () => {
    const { units } = buildSourceManifest("import-routed", parsed, assets);
    const routed = routeSourceUnits(units);
    const batches = batchSourceUnits(routed, 45);
    const batchedIds = batches.flatMap((batch) =>
      batch.units.map((unit) => unit._id),
    );

    expect(routed.every((unit) => unit.assignments.length > 0)).toBe(true);
    expect(new Set(batchedIds)).toEqual(
      new Set(routed.map((unit) => unit._id)),
    );
    expect(
      routed.find((unit) => unit.locatorType === "xlsx_range").assignments,
    ).toContain("finance");
    expect(
      routed.find((unit) => unit.locatorType === "table").assignments,
    ).toContain("schedule");
  });

  it("routes natural-language project dates and excludes staffing tables from delivery", () => {
    const routed = routeSourceUnits([
      {
        _id: "source-date-start",
        assetId: "asset-docx",
        assetName: "application.docx",
        locatorType: "paragraph",
        text: "The project must be ready to begin delivery on 1st April 2025.",
      },
      {
        _id: "source-date-end",
        assetId: "asset-docx",
        assetName: "application.docx",
        locatorType: "paragraph",
        text: "All projects must be completed and costs defrayed by 31st March 2026.",
      },
      {
        _id: "source-staffing",
        assetId: "asset-docx",
        assetName: "application.docx",
        locatorType: "table",
        text: "List the posts / roles and key responsibilities | Innovation Adviser 1/Project Manager | Day to day management and reporting",
      },
    ]);

    expect(routed[0].assignments).toEqual(
      expect.arrayContaining(["project", "schedule"]),
    );
    expect(routed[1].assignments).toEqual(
      expect.arrayContaining(["project", "schedule"]),
    );
    expect(routed[2].contextType).toBe("STAFFING_ROLES");
    expect(routed[2].assignments).not.toContain("delivery");
    expect(routed[2].assignments).not.toContain("reporting");
    expect(routed[2].assignments).toContain("planning");
  });

  it("accounts for DOCX table paragraphs once without sending duplicates to an agent", () => {
    const repeated =
      "Develop and oversee the implementation and delivery plan for the project";
    const routed = routeSourceUnits([
      {
        _id: "source-paragraph",
        assetId: "asset-docx",
        assetName: "application.docx",
        locatorType: "paragraph",
        text: repeated,
      },
      {
        _id: "source-table",
        assetId: "asset-docx",
        assetName: "application.docx",
        locatorType: "table",
        text: `Post | Key responsibilities | ${repeated}`,
      },
    ]);

    expect(routed[0]).toMatchObject({
      assignments: ["duplicate"],
      duplicateOf: "source-table",
    });
    expect(routed[1].assignments.length).toBeGreaterThan(0);
  });

  it("carries explicit lot headings onto following source units", () => {
    const routed = routeSourceUnits([
      {
        _id: "source-lot-one-heading",
        assetId: "asset-application",
        assetName: "application.docx",
        locatorType: "paragraph",
        sequence: 1,
        text: "Part 3 Section 1 for Lot 1 Supporting Business Growth",
      },
      {
        _id: "source-lot-one-activity",
        assetId: "asset-application",
        assetName: "application.docx",
        locatorType: "paragraph",
        sequence: 2,
        text: "Deliver one-to-one innovation support",
      },
      {
        _id: "source-lot-three-heading",
        assetId: "asset-application",
        assetName: "application.docx",
        locatorType: "paragraph",
        sequence: 3,
        text: "Part 3 Section 3 for Lot 3 Supporting Business Start-ups",
      },
      {
        _id: "source-lot-three-activity",
        assetId: "asset-application",
        assetName: "application.docx",
        locatorType: "paragraph",
        sequence: 4,
        text: "Deliver three accelerator cohorts",
      },
    ]);

    expect(routed.map((item) => item.scopeTag)).toEqual([
      "LOT_1",
      "LOT_1",
      "LOT_3",
      "LOT_3",
    ]);
  });
});

describe("specialist reconciliation and verification", () => {
  const unit = {
    _id: "source-unit-project",
    assetId: "asset-contract",
    locatorType: "pdf_page",
    page: 3,
    section: null,
    range: null,
    text: "The project will run from 1 April 2026 to 31 March 2027.",
  };

  it("turns conflicting specialist facts into a human-review conflict", () => {
    const result = resolveProjectFacts([
      {
        field: "startDate",
        value: "2026-04-01",
        confidence: 0.92,
        sourceRefs: [],
      },
      {
        field: "startDate",
        value: "2026-05-01",
        confidence: 0.88,
        sourceRefs: [],
      },
    ]);

    expect(result.startDate.status).toBe("CONFLICT");
    expect(result.startDate.reviewNote).toMatch(/conflicting/i);
  });

  it("extracts explicit project delivery dates deterministically", () => {
    const facts = extractDeterministicProjectFacts([
      {
        ...unit,
        _id: "source-start",
        text: "The project should be ready to begin delivery on 1st April 2025.",
      },
      {
        ...unit,
        _id: "source-end",
        text: "All projects must be completed and costs defrayed by 31st March 2026.",
      },
      {
        ...unit,
        _id: "source-signature",
        text: "Signed by M Davidson on 31st January 2025.",
      },
    ]);

    expect(facts.map(({ field, value }) => ({ field, value }))).toEqual([
      { field: "startDate", value: "2025-04-01" },
      { field: "endDate", value: "2026-03-31" },
    ]);
    expect(facts.every((fact) => fact.sourceRefs[0].excerptHash)).toBe(true);
  });

  it("preserves an extracted person and role when no CRM user can be linked", () => {
    const sourceRefs = [
      {
        sourceUnitId: unit._id,
        assetId: unit.assetId,
        excerpt: unit.text,
      },
    ];
    const reconciled = reconcileSpecialistResults(
      {
        project: {
          facts: [
            {
              field: "leadName",
              value: "Melanie Davidson",
              confidence: 0.99,
              sourceRefs,
            },
            {
              field: "managerRole",
              value: "Innovation Adviser 1/Project Manager",
              confidence: 0.99,
              sourceRefs,
            },
            {
              field: "reportingLine",
              value: "Management Team governed by the Board",
              confidence: 0.95,
              sourceRefs,
            },
          ],
        },
      },
      [],
    );

    expect(reconciled.proposal.project.leadId).toMatchObject({
      value: null,
      extractedValue: "Melanie Davidson",
      resolution: "CRM_USER_NOT_FOUND",
    });
    expect(reconciled.proposal.project.managerId).toMatchObject({
      value: null,
      extractedValue: "Innovation Adviser 1/Project Manager",
      resolution: "ROLE_ONLY",
    });
    expect(reconciled.proposal.project.reportingToId).toMatchObject({
      value: null,
      extractedValue: "Management Team governed by the Board",
      resolution: "OVERSIGHT_ONLY",
    });
  });

  it("keeps only awarded-scope outputs, dates and recipient responsibilities", () => {
    const source = ({ id, assetId, sequence, text, scopeTag = null }) => ({
      _id: id,
      assetId,
      assetName: `${assetId}.docx`,
      locatorType: "paragraph",
      paragraph: sequence,
      section: `Paragraph ${sequence}`,
      sequence,
      text,
      textHash: createHash("sha256").update(text).digest("hex"),
      charCount: text.length,
      assignments: ["project", "delivery", "schedule", "planning"],
      scopeTag,
    });
    const sourceUnits = [
      source({
        id: "source-contract-title",
        assetId: "asset-contract",
        sequence: 1,
        text: "Grant Funding Agreement between Nottingham City Council and Medilink Midlands Limited (the Recipient). PROJECT TITLE: UKSPF OC2 Lot 1 Supporting Business Growth",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-contract-period",
        assetId: "asset-contract",
        sequence: 2,
        text: "GRANT PERIOD: 1st April 2025 to 31st March 2026",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-contract-output",
        assetId: "asset-contract",
        sequence: 3,
        text: "Number of enterprises receiving non-financial support | 16",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-council-label",
        assetId: "asset-contract",
        sequence: 4,
        text: "For Nottingham City Council",
      }),
      source({
        id: "source-council-contact",
        assetId: "asset-contract",
        sequence: 5,
        text: "Alex Reader, Economic Development Programmes Manager",
      }),
      source({
        id: "source-recipient-label",
        assetId: "asset-contract",
        sequence: 6,
        text: "For Medilink Midlands Ltd",
      }),
      source({
        id: "source-recipient-contact",
        assetId: "asset-contract",
        sequence: 7,
        text: "Melanie Davidson",
      }),
      source({
        id: "source-application-deadline",
        assetId: "asset-application",
        sequence: 1,
        text: "Applications must be received by 2nd February 2025",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-lot-three-output",
        assetId: "asset-application",
        sequence: 2,
        text: "Lot 3: Number of potential entrepreneurs assisted | 29",
        scopeTag: "LOT_3",
      }),
      source({
        id: "source-lot-three-plan",
        assetId: "asset-application",
        sequence: 3,
        text: "Lot 3 delivery includes three accelerator cohorts",
        scopeTag: "LOT_3",
      }),
      source({
        id: "source-lot-one-plan",
        assetId: "asset-application",
        sequence: 4,
        text: "Lot 1 delivery includes one-to-one innovation support",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-data-control",
        assetId: "asset-contract",
        sequence: 8,
        text: "Electronic files must be protected and destroyed securely",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-audit-control",
        assetId: "asset-contract",
        sequence: 9,
        text: "The recipient must provide five working days notice of audit",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-procurement-control",
        assetId: "asset-contract",
        sequence: 10,
        text: "The recipient must ensure value for money in procurement",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-programme-guidance",
        assetId: "asset-guidance",
        sequence: 1,
        text: "Submit forecast outputs and outcomes to EMCCA",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-upstream-title",
        assetId: "asset-upstream",
        sequence: 1,
        text: "East Midlands Combined County Authority and Nottingham City Council Grant Funding Agreement for the UKSPF allocation",
        scopeTag: "LOT_1",
      }),
      source({
        id: "source-upstream-reporting",
        assetId: "asset-upstream",
        sequence: 2,
        text: "Nottingham City Council will submit forecast outputs and outcomes to EMCCA",
        scopeTag: "LOT_1",
      }),
    ];
    const ref = (id) => {
      const sourceUnit = sourceUnits.find((item) => item._id === id);
      return {
        sourceUnitId: sourceUnit._id,
        assetId: sourceUnit.assetId,
        excerpt: sourceUnit.text,
      };
    };
    const reconciled = reconcileSpecialistResults(
      {
        project: {
          documentProfile: { archetype: "GRANT_AGREEMENT" },
          documents: [
            {
              assetId: "asset-contract",
              documentType: "SUPPORTING_DOCUMENT",
              title: "Grant funding agreement",
              effectiveDate: null,
              reason: "Model classification",
              sourceRefs: [ref("source-contract-title")],
            },
            {
              assetId: "asset-application",
              documentType: "APPLICATION",
              title: "Application form",
              effectiveDate: null,
              reason: "Supporting application",
              sourceRefs: [ref("source-application-deadline")],
            },
            {
              assetId: "asset-guidance",
              documentType: "SUPPORTING_DOCUMENT",
              title: "UKSPF Monitoring and Evaluation Guidance",
              effectiveDate: null,
              reason: "Programme-level guidance",
              sourceRefs: [ref("source-programme-guidance")],
            },
            {
              assetId: "asset-upstream",
              documentType: "SCHEDULE",
              title: "Project time plan",
              effectiveDate: null,
              reason: "Model classification",
              sourceRefs: [ref("source-upstream-title")],
            },
          ],
          facts: [
            {
              field: "name",
              value: "UKSPF OC2 Lot 1 Supporting Business Growth",
              confidence: 1,
              sourceRefs: [ref("source-contract-title")],
            },
            {
              field: "startDate",
              value: "2025-04-01",
              confidence: 1,
              sourceRefs: [ref("source-contract-period")],
            },
            {
              field: "endDate",
              value: "2026-03-31",
              confidence: 1,
              sourceRefs: [
                {
                  ...ref("source-contract-period"),
                  sourceUnitId: "source-stale-contract-period",
                },
              ],
            },
            {
              field: "managerName",
              value: "Alex Reader",
              confidence: 1,
              sourceRefs: [ref("source-council-contact")],
            },
            {
              field: "managerRole",
              value: "Economic Development Programmes Manager",
              confidence: 1,
              sourceRefs: [ref("source-council-contact")],
            },
            {
              field: "reportingToName",
              value: "Melanie Davidson",
              confidence: 1,
              sourceRefs: [ref("source-recipient-contact")],
            },
          ],
        },
        delivery: {
          obligations: [],
          outputs: [
            {
              code: "LOT1",
              name: "Enterprises receiving non-financial support",
              targetValue: 16,
              targetUnit: "enterprises",
              reportingPeriod: "2025-26",
              evidenceRequirements: [],
              sourceRefs: [ref("source-contract-output")],
            },
            {
              code: "LOT3",
              name: "Potential entrepreneurs assisted",
              targetValue: 29,
              targetUnit: "entrepreneurs",
              reportingPeriod: "2025-26",
              evidenceRequirements: [],
              sourceRefs: [ref("source-lot-three-output")],
            },
          ],
        },
        schedule: {
          scheduleItems: [
            {
              kind: "DEADLINE",
              title: "Applications must be received",
              obligationTitle: null,
              startDate: "2025-02-02",
              endDate: "2025-02-02",
              venue: null,
              sourceRefs: [ref("source-application-deadline")],
            },
            {
              kind: "MILESTONE",
              title: "Project commencement",
              obligationTitle: null,
              startDate: "2025-04-01",
              endDate: "2025-04-01",
              venue: null,
              sourceRefs: [ref("source-contract-period")],
            },
            {
              kind: "MILESTONE",
              title: "Grant Period",
              obligationTitle: null,
              startDate: "2026-03-31",
              endDate: "2026-03-31",
              venue: null,
              sourceRefs: [ref("source-contract-period")],
            },
            {
              kind: "MILESTONE",
              title: "Project Planned End Date",
              obligationTitle: null,
              startDate: "2026-03-31",
              endDate: "2026-03-31",
              venue: null,
              sourceRefs: [],
            },
          ],
        },
        planning: {
          activities: [
            {
              activityKey: "lot-one-support",
              title: "Deliver one-to-one innovation support",
              workstream: "Business support",
              planDisposition: "INCLUDE",
              kind: "ACTIVITY",
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [ref("source-lot-one-plan")],
            },
            {
              activityKey: "lot-three-accelerators",
              title: "Deliver three accelerator cohorts",
              workstream: "Business start-up",
              planDisposition: "INCLUDE",
              kind: "ACTIVITY",
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [ref("source-lot-three-plan")],
            },
            {
              activityKey: "protect-electronic-files",
              title: "Protect electronic files",
              workstream: "Data management",
              planDisposition: "INCLUDE",
              kind: "CONTROL",
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [ref("source-data-control")],
            },
            {
              activityKey: "audit-notice",
              title: "Provide five working days notice of audit",
              workstream: "Audit",
              planDisposition: "INCLUDE",
              kind: "CONTROL",
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [ref("source-audit-control")],
            },
            {
              activityKey: "procurement-value",
              title: "Ensure Value for Money in Procurement",
              workstream: "Procurement",
              planDisposition: "INCLUDE",
              kind: "CONTROL",
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [ref("source-procurement-control")],
            },
            {
              activityKey: "emcca-forecast",
              title: "Submit forecast outputs and outcomes to EMCCA",
              workstream: "Programme reporting",
              planDisposition: "INCLUDE",
              kind: "DELIVERABLE",
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [ref("source-programme-guidance")],
            },
            {
              activityKey: "upstream-emcca-forecast",
              title: "Submit forecast outputs and outcomes to EMCCA",
              workstream: "Programme reporting",
              planDisposition: "INCLUDE",
              kind: "DELIVERABLE",
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [ref("source-upstream-reporting")],
            },
          ],
          openQuestions: [],
        },
        finance: { financeCandidates: [], workbookFindings: [] },
        reporting: { reportingModules: [], coverage: [] },
      },
      [],
      sourceUnits,
    );

    expect(reconciled.proposal.outputs.map((item) => item.code)).toEqual([
      "LOT1",
    ]);
    expect(reconciled.proposal.obligations.map((item) => item.title)).toEqual([
      "Project commencement",
      "Grant Period",
    ]);
    expect(reconciled.proposal.project.managerId).toMatchObject({
      value: null,
      extractedValue: null,
    });
    expect(reconciled.proposal.project.managerRole).toMatchObject({
      value: null,
    });
    expect(reconciled.proposal.project.reportingToId).toMatchObject({
      value: null,
      extractedValue: null,
    });
    expect(
      reconciled.proposal.project.endDate.sourceRefs[0].sourceUnitId,
    ).toBe("source-contract-period");
    expect(
      verifySourceBackedProposal(reconciled.proposal, sourceUnits),
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "project.endDate",
          code: "SOURCE_EXCERPT_MISMATCH",
        }),
      ]),
    );
    expect(reconciled.proposal.planItems.map((item) => item.name)).toEqual([
      "Deliver one-to-one innovation support",
      "Project commencement",
      "Project completion",
    ]);
    expect(
      reconciled.profile.documents.find(
        (document) => document.assetId === "asset-contract",
      ),
    ).toMatchObject({ documentType: "EXECUTED_CONTRACT" });
  });

  it("blocks a fact whose quoted source is not present in its source unit", () => {
    const excerpt = "The grant value is £500,000.";
    const proposal = {
      project: {
        name: {
          value: "Unsupported programme",
          status: "EXPLICIT",
          sourceRefs: [
            {
              sourceUnitId: unit._id,
              assetId: unit.assetId,
              locatorType: unit.locatorType,
              page: unit.page,
              section: null,
              range: null,
              excerpt,
              excerptHash: createHash("sha256").update(excerpt).digest("hex"),
            },
          ],
        },
      },
      obligations: [],
      outputs: [],
      coverage: [],
      finance: null,
    };

    expect(verifySourceBackedProposal(proposal, [unit])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "SOURCE_EXCERPT_MISMATCH",
          severity: "BLOCKER",
        }),
      ]),
    );
  });

  it("requires a finance source only when a finance term has a value", () => {
    const baseProposal = {
      project: {},
      obligations: [],
      outputs: [],
      planItems: [],
      coverage: [],
    };

    expect(
      verifySourceBackedProposal(
        {
          ...baseProposal,
          finance: {
            sourceRefs: [],
            contractValue: null,
            approvedBudget: null,
            currency: "£",
            matchFunding: null,
          },
        },
        [unit],
      ),
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_SOURCE_REFERENCE",
          path: "finance",
        }),
      ]),
    );

    expect(
      verifySourceBackedProposal(
        {
          ...baseProposal,
          finance: {
            sourceRefs: [],
            contractValue: 125000,
            approvedBudget: null,
            currency: "GBP",
            matchFunding: null,
          },
        },
        [unit],
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_SOURCE_REFERENCE",
          path: "finance",
        }),
      ]),
    );
  });

  it("accepts human-confirmed project fields without contract citations", () => {
    const proposal = {
      project: {
        type: {
          value: "Business support",
          status: "EXPLICIT",
          sourceRefs: [],
          origin: "HUMAN",
          humanConfirmedBy: "usr-maya",
        },
        managerId: {
          value: "usr-raghul",
          status: "EXPLICIT",
          sourceRefs: [],
          origin: "HUMAN",
          humanConfirmedBy: "usr-maya",
        },
      },
      obligations: [
        {
          title: "Record match funding in financial reports",
          sourceRefs: [],
        },
      ],
      outputs: [],
      planItems: [],
      coverage: [],
      finance: null,
    };

    const issues = verifySourceBackedProposal(proposal, [unit]);

    expect(issues).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_SOURCE_REFERENCE",
          path: "project.type",
        }),
        expect.objectContaining({
          code: "MISSING_SOURCE_REFERENCE",
          path: "project.managerId",
        }),
      ]),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_SOURCE_REFERENCE",
          path: "obligations.0",
        }),
      ]),
    );
  });

  it("creates direct human questions for missing and conflicting fields", () => {
    const questions = buildHumanQuestions(
      {
        project: {
          name: { value: null, status: "MISSING" },
          startDate: { value: "2026-04-01", status: "CONFLICT" },
        },
        coverage: [],
      },
      [],
    );

    expect(questions.map((question) => question.field)).toEqual(
      expect.arrayContaining(["name", "startDate", "coverage", "outputs"]),
    );
    expect(questions.every((question) => question.status === "OPEN")).toBe(
      true,
    );
  });

  it("does not turn an application title or signature into project contract facts", () => {
    const reconciled = reconcileSpecialistResults({
      project: {
        documentProfile: { archetype: "APPLICATION" },
        documents: [
          {
            assetId: unit.assetId,
            documentType: "APPLICATION",
            title: "UKSPF Open Call 2 Application",
            effectiveDate: "2025-01-31",
            sourceRefs: [],
          },
        ],
        facts: [
          {
            field: "name",
            value: "UKSPF Open Call 2 – Supporting Local Businesses",
            confidence: 0.99,
            sourceRefs: [],
          },
        ],
      },
    });

    expect(reconciled.proposal.project.name.status).toBe("MISSING");
    expect(reconciled.profile.documents[0]).toMatchObject({
      documentType: "APPLICATION",
      effectiveDate: null,
      applicationSignedDate: "2025-01-31",
    });
    expect(reconciled.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "GENERIC_APPLICATION_TITLE" }),
      ]),
    );
  });

  it("records one auditable receipt per specialist without a live API key", async () => {
    const routedUnit = {
      ...unit,
      assetName: "agreement.pdf",
      textHash: createHash("sha256").update(unit.text).digest("hex"),
      charCount: unit.text.length,
      quality: "READABLE",
      assignments: [
        "project",
        "delivery",
        "schedule",
        "planning",
        "finance",
        "reporting",
      ],
    };
    const sourceRefs = [
      {
        sourceUnitId: "source-unit-projecx",
        assetId: unit.assetId,
        excerpt: `${unit.text} This unrelated sentence must not enter the citation.`,
      },
    ];
    const mockOutputs = {
      project: {
        documentProfile: {
          archetype: "Grant agreement",
          funder: null,
          sector: null,
          geography: null,
        },
        documents: [],
        facts: [
          {
            field: "startDate",
            value: "2026-04-01",
            confidence: 0.95,
            sourceRefs,
          },
        ],
      },
      delivery: { obligations: [], outputs: [] },
      schedule: { scheduleItems: [] },
      finance: { finance: null, workbookFindings: [] },
      reporting: { reportingModules: [], coverage: [] },
      planning: { activities: [], openQuestions: [] },
    };

    let activeCalls = 0;
    let maximumActiveCalls = 0;
    const result = await runGeminiSpecialists({
      importId: "import-mocked-agents",
      sourceUnits: [routedUnit],
      modelId: "mock-gemini",
      invoke: async ({ specialist }) => {
        activeCalls += 1;
        maximumActiveCalls = Math.max(maximumActiveCalls, activeCalls);
        await new Promise((resolve) => setTimeout(resolve, 10));
        activeCalls -= 1;
        return {
          data: mockOutputs[specialist],
          usage: { inputTokens: 10, outputTokens: 5 },
        };
      },
    });
    const reconciled = reconcileSpecialistResults(result.results, []);

    expect(result.receipts).toHaveLength(6);
    expect(
      result.receipts.every((receipt) => receipt.modelId === "mock-gemini"),
    ).toBe(true);
    expect(
      result.receipts.every((receipt) => receipt.sourceUnitIds[0] === unit._id),
    ).toBe(true);
    expect(result.processedUnitIds).toEqual([unit._id]);
    expect(maximumActiveCalls).toBeGreaterThan(1);
    expect(reconciled.proposal.project.startDate.value).toBe("2026-04-01");
    expect(
      reconciled.proposal.project.startDate.sourceRefs[0].sourceUnitId,
    ).toBe(unit._id);
    expect(
      reconciled.proposal.project.startDate.sourceRefs[0].excerptHash,
    ).toHaveLength(64);
    expect(
      verifySourceBackedProposal(reconciled.proposal, [routedUnit]),
    ).toEqual([]);
  });

  it("creates progress from completed server stages", () => {
    const run = createProcessingRun({
      importId: "import-progress",
      version: 1,
      processor: "gemini",
      assetCount: 2,
    });
    expect(run.stages.map((stage) => stage.id)).toEqual([
      "ingest",
      "classify",
      "project",
      "delivery",
      "schedule",
      "planning",
      "finance",
      "reporting",
      "reconcile",
      "review",
      "verify",
      "human-review",
    ]);
    expect(run.progress).toBe(0);
    expect(run.status).toBe("RUNNING");
  });

  it("runs a final planning synthesis over grounded candidates", async () => {
    const sourceRefs = [
      {
        sourceUnitId: unit._id,
        assetId: unit.assetId,
        excerpt: unit.text,
      },
    ];
    const result = await runGeminiPlanningSynthesis({
      importId: "import-plan-synthesis",
      sourceUnits: [
        {
          ...unit,
          assignments: ["planning"],
          textHash: createHash("sha256").update(unit.text).digest("hex"),
          charCount: unit.text.length,
        },
      ],
      results: {
        project: { facts: [] },
        schedule: { scheduleItems: [] },
        planning: {
          activities: [
            {
              activityKey: "diagnostic",
              title: "Complete business diagnostic",
              sourceRefs,
            },
          ],
          openQuestions: [],
        },
      },
      modelId: "mock-gemini",
      invoke: async ({ specialist }) => {
        expect(specialist).toBe("planning_synthesis");
        return {
          data: {
            activities: [
              {
                activityKey: "diagnostic",
                title: "Complete business diagnostic",
                workstream: "Business diagnostic",
                description: "Assess the business and route suitable support.",
                kind: "ACTIVITY",
                ownerRole: "Innovation Adviser",
                startDate: "2025-04-01",
                endDate: "2025-05-31",
                timingBasis: "PROPOSED_WINDOW",
                timingRationale: "Diagnostic precedes tailored support.",
                dependsOnKeys: [],
                deliverables: ["Completed diagnostic"],
                kpis: [],
                evidenceRequirements: ["CRM record"],
                confidence: 0.9,
                sourceRefs,
              },
            ],
            openQuestions: [],
          },
          usage: { inputTokens: 20, outputTokens: 10 },
        };
      },
    });

    expect(result.result.activities[0]).toMatchObject({
      title: "Complete business diagnostic",
      timingBasis: "PROPOSED_WINDOW",
    });
    expect(result.receipts[0].specialist).toBe("planning-synthesis");
  });

  it("keeps the Gemini planning transport schema free of combinatorial limits", async () => {
    const sourceRefs = [
      {
        sourceUnitId: unit._id,
        assetId: unit.assetId,
        excerpt: unit.text,
      },
    ];
    let transportSchema;
    await runGeminiPlanningSynthesis({
      importId: "import-plan-schema",
      sourceUnits: [
        {
          ...unit,
          assignments: ["planning"],
          textHash: createHash("sha256").update(unit.text).digest("hex"),
          charCount: unit.text.length,
        },
      ],
      results: {
        project: { facts: [] },
        schedule: { scheduleItems: [] },
        planning: {
          activities: [
            {
              activityKey: "diagnostic",
              title: "Complete business diagnostic",
              sourceRefs,
            },
          ],
          openQuestions: [],
        },
      },
      invoke: async ({ schema }) => {
        transportSchema = schema;
        return { data: { activities: [], openQuestions: [] } };
      },
    });

    const activitySchema = transportSchema.properties.activities;
    expect(activitySchema.maxItems).toBeUndefined();
    expect(
      activitySchema.items.properties.plannedInstances.minimum,
    ).toBeUndefined();
    expect(activitySchema.items.properties.confidence.maximum).toBeUndefined();
  });

  it("does not turn staffing responsibility tables into Gantt activities", async () => {
    const staffingUnit = {
      ...unit,
      _id: "source-staffing-role",
      assignments: ["planning"],
      contextType: "STAFFING_ROLES",
      text: "Events Manager: day-to-day management of the events programme",
    };
    staffingUnit.textHash = createHash("sha256")
      .update(staffingUnit.text)
      .digest("hex");
    staffingUnit.charCount = staffingUnit.text.length;
    const staffingRef = {
      sourceUnitId: staffingUnit._id,
      assetId: staffingUnit.assetId,
      excerpt: staffingUnit.text,
    };
    const result = await runGeminiPlanningSynthesis({
      importId: "import-staffing-filter",
      sourceUnits: [staffingUnit],
      results: {
        project: { facts: [] },
        schedule: { scheduleItems: [] },
        planning: {
          activities: [
            {
              activityKey: "manage-events",
              title: "Manage events programme",
              sourceRefs: [staffingRef],
            },
          ],
          openQuestions: [],
        },
      },
      invoke: async () => ({
        data: {
          activities: [
            {
              activityKey: "manage-events",
              title: "Manage events programme",
              sourceRefs: [staffingRef],
            },
          ],
          openQuestions: [],
        },
      }),
    });

    expect(result.result.activities).toEqual([]);
  });

  it("can run only the planning specialist for a plan upgrade", async () => {
    const routedUnit = {
      ...unit,
      assignments: ["planning"],
      textHash: createHash("sha256").update(unit.text).digest("hex"),
      charCount: unit.text.length,
    };
    const invoked = [];
    const result = await runGeminiSpecialists({
      importId: "import-plan-upgrade",
      sourceUnits: [routedUnit],
      specialistNames: ["planning"],
      invoke: async ({ specialist }) => {
        invoked.push(specialist);
        return {
          data: { activities: [], openQuestions: [] },
          usage: { inputTokens: 10, outputTokens: 5 },
        };
      },
    });

    expect(invoked).toEqual(["planning"]);
    expect(Object.keys(result.results)).toEqual(["planning"]);
    expect(result.receipts).toHaveLength(1);
  });

  it("retries a truncated structured response instead of failing the import", async () => {
    const routedUnit = {
      ...unit,
      assignments: ["planning"],
      textHash: createHash("sha256").update(unit.text).digest("hex"),
      charCount: unit.text.length,
    };
    let attempts = 0;
    const result = await runGeminiSpecialists({
      importId: "import-truncated-json",
      sourceUnits: [routedUnit],
      specialistNames: ["planning"],
      invoke: async () => {
        attempts += 1;
        if (attempts === 1) return { text: '{"activities":[' };
        return {
          data: { activities: [], openQuestions: [] },
          usage: { inputTokens: 10, outputTokens: 5 },
        };
      },
    });

    expect(attempts).toBe(2);
    expect(result.results.planning).toEqual({
      activities: [],
      openQuestions: [],
    });
  });

  it("splits a max-token batch and reports source accounting incrementally", async () => {
    process.env.GEMINI_JSON_RETRY_ATTEMPTS = "1";
    const sourceUnits = ["one", "two"].map((suffix, index) => {
      const text = `Reporting clause ${suffix}`;
      return {
        ...unit,
        _id: `source-reporting-${suffix}`,
        sequence: index,
        assignments: ["reporting"],
        text,
        textHash: createHash("sha256").update(text).digest("hex"),
        charCount: text.length,
      };
    });
    const calls = [];
    const progress = [];
    const result = await runGeminiSpecialists({
      importId: "import-split-truncated-json",
      sourceUnits,
      specialistNames: ["reporting"],
      onSpecialistProgress: async (_specialist, update) => {
        progress.push(update);
      },
      invoke: async ({ sourceUnits: batch }) => {
        calls.push(batch.map((item) => item._id));
        if (batch.length > 1)
          return {
            text: '{"reportingModules":[],"coverage":[',
            candidates: [{ finishReason: "MAX_TOKENS" }],
          };
        return {
          data: {
            reportingModules: [],
            coverage: [
              {
                clause: batch[0].text,
                status: "EXTRACTED",
                reason: "Explicit reporting clause",
                sourceRefs: [
                  {
                    sourceUnitId: batch[0]._id,
                    assetId: batch[0].assetId,
                    excerpt: batch[0].text,
                  },
                ],
              },
            ],
          },
          usage: { inputTokens: 10, outputTokens: 5 },
        };
      },
    });

    expect(calls).toEqual([
      ["source-reporting-one", "source-reporting-two"],
      ["source-reporting-one"],
      ["source-reporting-two"],
    ]);
    expect(result.results.reporting.coverage).toHaveLength(2);
    expect(result.receipts).toHaveLength(2);
    expect(new Set(result.processedUnitIds)).toEqual(
      new Set(sourceUnits.map((item) => item._id)),
    );
    expect(
      progress
        .filter((update) => Number.isInteger(update.processedUnitCount))
        .map((update) => update.processedUnitCount),
    ).toEqual([1, 2]);
  });

  it("rebuilds only the plan while preserving reviewed proposal data", () => {
    const reviewedProject = {
      name: { value: "Human corrected name", origin: "HUMAN" },
      startDate: { value: "2025-04-01", origin: "HUMAN" },
      endDate: { value: "2026-03-31", origin: "HUMAN" },
      managerId: { value: "usr-maya", origin: "HUMAN" },
    };
    const proposal = {
      project: reviewedProject,
      obligations: [{ id: "obligation-one", title: "Support businesses" }],
      outputs: [{ code: "P1", name: "Businesses supported" }],
      finance: null,
      coverage: [],
      planItems: [{ id: "legacy-plan", name: "Legacy row" }],
    };
    const upgraded = mergePlanningUpgrade(proposal, [
      {
        activityKey: "mobilise",
        title: "Mobilise delivery team",
        workstream: "Mobilisation",
        kind: "ACTIVITY",
        startDate: "2025-04-01",
        endDate: "2025-04-30",
        timingBasis: "PROPOSED_WINDOW",
        sourceRefs: [],
      },
    ]);

    expect(upgraded.project).toBe(reviewedProject);
    expect(upgraded.obligations).toBe(proposal.obligations);
    expect(upgraded.outputs).toBe(proposal.outputs);
    expect(upgraded.planItems).toEqual([
      expect.objectContaining({
        name: "Mobilise delivery team",
        startDate: null,
        endDate: null,
        dateBasis: "HUMAN_REQUIRED",
        reviewStatus: "REVIEW_REQUIRED",
      }),
    ]);
  });

  it("restores an explicitly stated final review without inventing a closure dependency", () => {
    const reviewUnit = {
      ...unit,
      _id: "source-final-review",
      text: "A final review of the project will be carried out to demonstrate impact.",
    };
    const proposal = {
      project: {
        startDate: { value: "2025-04-01" },
        endDate: { value: "2026-03-31" },
      },
      planItems: [],
    };
    const upgraded = mergePlanningUpgrade(
      proposal,
      [
        {
          activityKey: "project-completion",
          title: "Project Completion and Cost Defrayal",
          workstream: "Project Management",
          phase: "Closure",
          kind: "MILESTONE",
          timingBasis: "EXACT_DATE",
          startDate: "2026-03-31",
          endDate: "2026-03-31",
          sourceRefs: [],
        },
      ],
      [reviewUnit],
    );

    const review = upgraded.planItems.find((item) =>
      /final project impact review/i.test(item.name),
    );
    const completion = upgraded.planItems.find((item) =>
      /completion and cost defrayal/i.test(item.name),
    );
    expect(review).toMatchObject({
      kind: "Control",
      phase: "Closure",
      ownerId: null,
      dateBasis: "HUMAN_REQUIRED",
    });
    expect(review.sourceRefs[0]).toMatchObject({
      sourceUnitId: reviewUnit._id,
      assetId: reviewUnit.assetId,
    });
    expect(completion.dependencyIds).not.toContain(review.id);
  });

  it("repairs a model citation id when its exact source excerpt is available", () => {
    const matchingUnit = {
      ...unit,
      _id: "source-budget",
      text: "Set up of budget cost centre within financial management system (Xero).",
    };
    const proposal = {
      project: {},
      obligations: [
        {
          id: "obligation-budget",
          title: "Financial Planning",
          sourceRefs: [
            {
              sourceUnitId: "source-hallucinated",
              assetId: matchingUnit.assetId,
              excerpt: matchingUnit.text,
            },
          ],
        },
      ],
      planItems: [],
    };

    const upgraded = mergePlanningUpgrade(proposal, [], [matchingUnit]);

    expect(upgraded.obligations[0].sourceRefs).toEqual([
      expect.objectContaining({
        sourceUnitId: matchingUnit._id,
        assetId: matchingUnit.assetId,
        excerpt: matchingUnit.text,
      }),
    ]);
  });

  it("blocks invalid operational dates and dependency cycles", () => {
    const proposal = {
      project: {
        startDate: { value: "2025-04-01" },
        endDate: { value: "2026-03-31" },
      },
      planItems: [
        {
          id: "plan-one",
          name: "First activity",
          startDate: "2025-05-02",
          endDate: "2025-05-01",
          dateBasis: "PROPOSED_WINDOW",
          reviewStatus: "REVIEW_REQUIRED",
          dependencyIds: ["plan-two"],
          sourceRefs: [],
        },
        {
          id: "plan-two",
          name: "Second activity",
          startDate: "2025-05-03",
          endDate: "2025-05-04",
          dateBasis: "PROPOSED_WINDOW",
          reviewStatus: "REVIEW_REQUIRED",
          dependencyIds: ["plan-one"],
          sourceRefs: [],
        },
      ],
    };
    expect(validateOperationalPlan(proposal)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "INVALID_PLAN_DATE_ORDER" }),
        expect.objectContaining({ code: "PLAN_DEPENDENCY_CYCLE" }),
      ]),
    );
  });
});

describe("contract control and target separation", () => {
  const controlUnit = {
    _id: "source-control",
    assetId: "asset-agreement",
    assetName: "agreement.docx",
    locatorType: "paragraph",
    section: "Performance management",
    page: null,
    range: null,
    textHash: "hash-control",
    text: "Where performance is below 85% of profile for two consecutive quarters, a Performance Improvement Plan may be required. The plan will normally be for a period of 3 months. Financial records must be retained for seven years after project completion.",
  };

  it("creates source-backed controls without presenting recommendations as contract clauses", () => {
    const controls = buildDeterministicContractControls([controlUnit]);

    expect(controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "PERFORMANCE",
          assertionType: "CONTRACTUAL",
          threshold: 85,
          status: "NOT_CONFIRMED",
          sourceRefs: [
            expect.objectContaining({ sourceUnitId: controlUnit._id }),
          ],
        }),
        expect.objectContaining({
          category: "RETENTION",
          assertionType: "CONTRACTUAL",
          retentionYears: 7,
        }),
      ]),
    );
    expect(controls.every((item) => item.assertionType !== "RECOMMENDED")).toBe(
      true,
    );
  });

  it("keeps quarterly output values as target rows rather than Gantt activities", () => {
    const rows = buildQuarterlyTargetProfile([
      {
        ...controlUnit,
        _id: "source-targets",
        locatorType: "table",
        section: "Outputs and outcomes",
        text: "Metric | Apr-Jun | Jul-Sep | Oct-Dec | Jan-Mar | Total\nEnterprises receiving non-financial support | 2 | 3 | 4 | 7 | 16",
      },
    ]);

    expect(rows).toEqual([
      expect.objectContaining({
        metric: "Enterprises receiving non-financial support",
        total: 16,
        periods: [
          expect.objectContaining({ label: "Apr-Jun", targetValue: 2 }),
          expect.objectContaining({ label: "Jul-Sep", targetValue: 3 }),
          expect.objectContaining({ label: "Oct-Dec", targetValue: 4 }),
          expect.objectContaining({ label: "Jan-Mar", targetValue: 7 }),
        ],
      }),
    ]);
  });

  it("preserves table row boundaries used by real quarterly profiles", () => {
    const rows = buildQuarterlyTargetProfile([
      {
        ...controlUnit,
        _id: "source-real-targets",
        locatorType: "table",
        text: "Outputs | Apr – Jun 25 | Jul – Sep 25 | Oct – Dec 25 | Jan – Mar 26 | 25-26 Total\nNumber of enterprises receiving non-financial support | 2 | 3 | 4 | 7 | 16\nNumber of enterprises receiving grants | 1 | 1 | 2 | 3 | 7",
      },
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ total: 16 });
    expect(rows[1]).toMatchObject({ total: 7 });
  });

  it("extracts a quarterly grant profile without treating it as Gantt work", () => {
    const rows = buildQuarterlyTargetProfile([
      {
        ...controlUnit,
        _id: "source-grant-profile",
        locatorType: "table",
        text: "Relating Quarter | UKSPF Funding Source | Available Grant\n01/04/25 – 30/06/25 | Revenue | £26,087\nCapital | £0.00\nTotal | £26,087\n01/07/25 – 30/09/25 | Revenue | £30,337\nCapital | £0.00\nTotal | £30,337",
      },
    ]);

    expect(rows).toEqual([
      expect.objectContaining({
        metric: "Available Grant",
        metricType: "FINANCE",
        unit: "GBP",
        total: 56424,
        periods: [
          { label: "01/04/25 – 30/06/25", targetValue: 26087 },
          { label: "01/07/25 – 30/09/25", targetValue: 30337 },
        ],
      }),
    ]);
  });

  it("keeps conflicting annual and quarterly grant totals visible", () => {
    const rows = buildQuarterlyTargetProfile([
      {
        ...controlUnit,
        _id: "source-annual-grant",
        locatorType: "table",
        text: "Financial Year | Period | Amount\n2025 - 2026 | April - March | £124,849",
      },
      {
        ...controlUnit,
        _id: "source-quarterly-grant",
        locatorType: "table",
        text: "Relating Quarter | UKSPF Funding Source | Available Grant\n01/04/25 – 30/06/25 | Revenue | £26,087\nTotal | £26,087\n01/07/25 – 30/09/25 | Revenue | £30,337\nTotal | £30,337\n01/10/25 – 31/12/25 | Revenue | £22,337\nTotal | £22,337\n01/01/26 – 31/03/26 | Revenue | £46,087\nTotal | £46,087",
      },
    ]);

    expect(rows.filter((row) => row.status === "SOURCE_CONFLICT")).toHaveLength(
      2,
    );
    expect(rows[0].reviewNote).toMatch(/124,848[\s\S]*124,849/);
  });

  it("flags ambiguous deadline wording without correcting the contract", () => {
    const issues = detectSourceWordingIssues([
      {
        ...controlUnit,
        text: "The Recipient will submit all evidence to Nottingham City Council later than the 5th working day following the end of the calendar year quarter.",
      },
    ]);

    expect(issues).toEqual([
      expect.objectContaining({
        code: "AMBIGUOUS_SOURCE_WORDING",
        severity: "REVIEW_REQUIRED",
        message: expect.stringMatching(/has not corrected it/i),
      }),
    ]);
  });

  it("turns extracted reporting coverage into cited controls without recommendations", () => {
    const controls = buildContractControls(
      [],
      [
        {
          clause: "Quarterly evidence submission",
          status: "NOT_CONFIRMED",
          reason: "Evidence must accompany each quarterly report.",
          sourceRefs: [
            {
              sourceUnitId: controlUnit._id,
              assetId: controlUnit.assetId,
              excerpt: "quarterly report",
            },
          ],
        },
      ],
    );

    expect(controls).toEqual([
      expect.objectContaining({
        title: "Quarterly evidence submission",
        category: "EVIDENCE_REPORTING",
        assertionType: "CONTRACTUAL",
      }),
    ]);
  });
});
