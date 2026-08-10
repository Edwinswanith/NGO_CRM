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
  createProcessingRun,
  extractDeterministicProjectFacts,
  reconcileSpecialistResults,
  resolveProjectFacts,
  verifySourceBackedProposal,
} from "../../server/contract-agent-pipeline.mjs";
import { runGeminiSpecialists } from "../../server/gemini-specialist-agents.mjs";

const environmentKeys = [
  "CONTRACT_ASSET_STORE",
  "CONTRACT_PROCESSOR",
  "CONTRACT_STORAGE",
  "ENABLE_CONTRACT_AGENT",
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
      assignments: ["project", "delivery", "schedule", "finance", "reporting"],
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

    expect(result.receipts).toHaveLength(5);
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
      "finance",
      "reporting",
      "reconcile",
      "verify",
      "human-review",
    ]);
    expect(run.progress).toBe(0);
    expect(run.status).toBe("RUNNING");
  });
});
