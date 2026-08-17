import { describe, expect, it } from "vitest";
import {
  buildCanonicalContractProjectSpec,
  buildCanonicalPlanningContext,
} from "../../server/contract-project-spec.mjs";

const sourceUnit = (id, text) => ({
  _id: id,
  assetId: "asset-contract",
  text,
  authorityRank: 100,
  locatorType: "paragraph",
  paragraph: 1,
});

const sourceRef = (unit) => ({
  sourceUnitId: unit._id,
  assetId: unit.assetId,
  excerpt: unit.text,
});

describe("canonical contract project specification", () => {
  it("normalises a grant into source-backed planning context without inventing dates or owners", () => {
    const period = sourceUnit(
      "source-period",
      "The grant period is 1 April 2025 to 31 March 2026.",
    );
    const delivery = sourceUnit(
      "source-delivery",
      "Provide diagnostic support to eligible businesses.",
    );
    const context = buildCanonicalPlanningContext({
      sourceUnits: [period, delivery],
      results: {
        project: {
          documentProfile: { archetype: "GRANT_AGREEMENT" },
          documents: [
            {
              assetId: "asset-contract",
              documentType: "EXECUTED_CONTRACT",
              title: "Grant Agreement",
              sourceRefs: [sourceRef(period)],
            },
          ],
          facts: [
            {
              field: "startDate",
              value: "2025-04-01",
              sourceRefs: [sourceRef(period)],
            },
            {
              field: "endDate",
              value: "2026-03-31",
              sourceRefs: [sourceRef(period)],
            },
          ],
        },
        delivery: {
          obligations: [
            {
              title: "Provide diagnostic support",
              sourceRefs: [sourceRef(delivery)],
            },
          ],
          outputs: [],
        },
        schedule: { scheduleItems: [] },
        planning: {
          activities: [
            {
              activityKey: "diagnostic-support",
              title: "Provide diagnostic support",
              startDate: null,
              endDate: null,
              ownerRole: null,
              timingBasis: "HUMAN_REQUIRED",
              sourceRefs: [sourceRef(delivery)],
            },
          ],
          openQuestions: [],
        },
        finance: { finance: null, workbookFindings: [] },
        reporting: { reportingModules: [], coverage: [] },
      },
    });

    expect(context.contractFamily).toBe("GRANT");
    expect(context.projectFacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "startDate", value: "2025-04-01" }),
        expect.objectContaining({ field: "endDate", value: "2026-03-31" }),
      ]),
    );
    expect(context.planningCandidates[0]).toMatchObject({
      activityKey: "diagnostic-support",
      startDate: null,
      endDate: null,
      ownerRole: null,
      timingBasis: "HUMAN_REQUIRED",
    });
    expect(context.sourceRegister.map((item) => item.sourceUnitId)).toEqual([
      "source-period",
      "source-delivery",
    ]);
  });

  it("does not apply grant templates to a service contract", () => {
    const service = sourceUnit(
      "source-service",
      "The supplier shall operate the support desk during business hours.",
    );
    const context = buildCanonicalPlanningContext({
      sourceUnits: [service],
      results: {
        project: {
          documentProfile: { archetype: "SERVICE_AGREEMENT" },
          documents: [],
          facts: [],
        },
        delivery: {
          obligations: [
            {
              title: "Operate the support desk",
              sourceRefs: [sourceRef(service)],
            },
          ],
          outputs: [],
        },
        schedule: { scheduleItems: [] },
        planning: { activities: [], openQuestions: [] },
        finance: { finance: null, workbookFindings: [] },
        reporting: { reportingModules: [], coverage: [] },
      },
    });

    expect(context.contractFamily).toBe("SERVICE");
    expect(JSON.stringify(context)).not.toMatch(/grant programme setup/i);
    expect(JSON.stringify(context)).not.toMatch(/quarterly grant reporting/i);
  });

  it("builds a versioned audit specification and retains human-input requirements", () => {
    const planSource = sourceUnit(
      "source-plan",
      "Run monthly business support workshops.",
    );
    const spec = buildCanonicalContractProjectSpec({
      importId: "import-spec",
      proposalVersion: 3,
      proposal: {
        project: {
          name: { value: "Business Support", sourceRefs: [sourceRef(planSource)] },
        },
        obligations: [],
        outputs: [],
        finance: null,
        reportingModules: [],
        coverage: [],
        planItems: [
          {
            id: "plan-workshops",
            name: "Run workshops",
            startDate: null,
            endDate: null,
            timingBasis: "HUMAN_REQUIRED",
            sourceRefs: [sourceRef(planSource)],
          },
        ],
      },
      profile: { contractFamily: "GRANT" },
      sourceUnits: [planSource],
      validationIssues: [],
      questions: [
        {
          id: "question-plan-workshops-date",
          target: "planItems.plan-workshops.startDate",
          prompt: "Confirm the workshop dates.",
        },
      ],
      review: { verdict: "NEEDS_HUMAN_REVIEW", findings: [] },
    });

    expect(spec).toMatchObject({
      schemaVersion: "contract-project-spec-v1",
      importId: "import-spec",
      proposalVersion: 3,
      contractFamily: "GRANT",
      review: { verdict: "NEEDS_HUMAN_REVIEW" },
    });
    expect(spec.deliveryPlan[0]).toMatchObject({
      id: "plan-workshops",
      startDate: null,
      endDate: null,
      timingBasis: "HUMAN_REQUIRED",
    });
    expect(spec.humanInputRequirements[0].target).toBe(
      "planItems.plan-workshops.startDate",
    );
  });
});
