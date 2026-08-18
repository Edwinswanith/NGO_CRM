import { describe, expect, it } from "vitest";
import {
  applyValidationResolution,
  suggestValidationSources,
} from "../../server/contract-validation-resolution.mjs";
import {
  normalizeProjectBoundaryMilestones,
  validateProposalConsistency,
  verifySourceBackedProposal,
} from "../../server/contract-agent-pipeline.mjs";
import { getApprovalBlockers } from "../../server/contract-intelligence.mjs";

const sourceUnit = {
  _id: "source-match-funding",
  importId: "import-resolution",
  assetId: "asset-contract",
  locatorType: "paragraph",
  paragraph: 154,
  section: "Paragraph 154",
  text: "5.7 The Recipient shall record in its financial reports the amount of Match Funding it receives including details of how it is used.",
};

function proposalFixture() {
  return {
    project: {
      type: {
        value: "Business support",
        status: "EXPLICIT",
        sourceRefs: [],
      },
    },
    obligations: [
      {
        id: "obligation-match-funding",
        title: "Record Match Funding in Financial Reports",
        description:
          "The Recipient shall record in its financial reports the amount of Match Funding it receives including details of how it is used.",
        sourceRefs: [],
      },
    ],
    outputs: [],
    planItems: [],
    coverage: [],
    finance: null,
  };
}

describe("contract validation resolution", () => {
  it("ranks an exact source-backed clause first without generating text", () => {
    const suggestions = suggestValidationSources(
      proposalFixture(),
      "obligations.0",
      [
        {
          ...sourceUnit,
          _id: "source-unrelated",
          paragraph: 10,
          section: "Paragraph 10",
          text: "The project will support local businesses.",
        },
        sourceUnit,
      ],
    );

    expect(suggestions[0]).toEqual(
      expect.objectContaining({
        sourceUnitId: sourceUnit._id,
        assetId: sourceUnit.assetId,
        excerpt:
          "The Recipient shall record in its financial reports the amount of Match Funding it receives including details of how it is used.",
        matchType: "EXACT",
      }),
    );
  });

  it("records explicit human provenance instead of requiring a citation", () => {
    const resolved = applyValidationResolution(
      proposalFixture(),
      {
        path: "project.type",
        decision: "HUMAN_PROVIDED",
        value: "Business support",
        reason: "Selected by the contract owner for internal reporting",
      },
      [],
      { _id: "usr-maya", name: "Maya Patel" },
    );

    expect(resolved.project.type).toEqual(
      expect.objectContaining({
        value: "Business support",
        origin: "HUMAN",
        humanConfirmedBy: "usr-maya",
        sourceRefs: [],
      }),
    );
    expect(verifySourceBackedProposal(resolved, [sourceUnit])).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "project.type" }),
      ]),
    );
  });

  it("can link a stored source or explicitly exclude an unsupported row", () => {
    const sourced = applyValidationResolution(
      proposalFixture(),
      {
        path: "obligations.0",
        decision: "USE_SOURCE",
        sourceUnitId: sourceUnit._id,
        reason: "Matched the obligation to clause 5.7",
      },
      [sourceUnit],
      { _id: "usr-maya", name: "Maya Patel" },
    );
    expect(sourced.obligations[0].sourceRefs[0]).toEqual(
      expect.objectContaining({ sourceUnitId: sourceUnit._id }),
    );

    const excluded = applyValidationResolution(
      proposalFixture(),
      {
        path: "obligations.0",
        decision: "EXCLUDE",
        reason: "The clause is not part of the recipient contract",
      },
      [sourceUnit],
      { _id: "usr-maya", name: "Maya Patel" },
    );
    expect(excluded.obligations[0]).toEqual(
      expect.objectContaining({
        reviewStatus: "EXCLUDED",
        resolutionStatus: "EXCLUDED",
        reviewedBy: "usr-maya",
      }),
    );
    expect(verifySourceBackedProposal(excluded, [sourceUnit])).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "obligations.0" }),
      ]),
    );
    expect(
      getApprovalBlockers(
        { ...excluded, coverage: [{ status: "EXCLUDED" }] },
        "impact",
        [],
      ),
    ).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Link a source to obligation/i),
      ]),
    );
  });

  it("requires an explicit owner decision for conflicting financial targets", () => {
    const proposal = {
      ...proposalFixture(),
      targetProfile: [
        {
          id: "target-grant",
          metricType: "FINANCE",
          metric: "Available Grant",
          status: "SOURCE_CONFLICT",
          reviewNote: "Annual and quarterly grant values differ",
          sourceRefs: [
            {
              sourceUnitId: sourceUnit._id,
              assetId: sourceUnit.assetId,
              excerpt: sourceUnit.text,
            },
          ],
        },
      ],
    };

    expect(validateProposalConsistency(proposal)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "SOURCE_VALUE_CONFLICT",
          severity: "BLOCKER",
          path: "targetProfile.0",
        }),
      ]),
    );
    expect(getApprovalBlockers(proposal, "operational", [])).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Available Grant.*conflict/i),
      ]),
    );

    const resolved = applyValidationResolution(
      proposal,
      {
        path: "targetProfile.0",
        decision: "HUMAN_PROVIDED",
        reason: "The contract owner confirmed the quarterly payment schedule",
      },
      [sourceUnit],
      { _id: "usr-maya", name: "Maya Patel" },
    );

    expect(resolved.targetProfile[0]).toEqual(
      expect.objectContaining({
        status: "HUMAN_CONFIRMED",
        resolutionStatus: "HUMAN_PROVIDED",
        humanConfirmedBy: "usr-maya",
        sourceRefs: proposal.targetProfile[0].sourceRefs,
      }),
    );
    expect(validateProposalConsistency(resolved)).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "SOURCE_VALUE_CONFLICT" }),
      ]),
    );
  });

  it("accepts one documented discrepancy across every matching cited target", () => {
    const conflictNote =
      "Quarterly amounts total GBP 124,848 while the annual table states GBP 124,849";
    const proposal = {
      ...proposalFixture(),
      targetProfile: [
        {
          id: "target-annual",
          metricType: "FINANCE",
          metric: "Annual Grant Award",
          total: 124849,
          status: "SOURCE_CONFLICT",
          reviewNote: conflictNote,
          sourceRefs: [{ sourceUnitId: "annual-source" }],
        },
        {
          id: "target-quarterly",
          metricType: "FINANCE",
          metric: "Available Grant",
          total: 124848,
          status: "SOURCE_CONFLICT",
          reviewNote: conflictNote,
          sourceRefs: [{ sourceUnitId: "quarterly-source" }],
        },
      ],
    };

    const resolved = applyValidationResolution(
      proposal,
      {
        path: "targetProfile.0",
        decision: "ACCEPT_DISCREPANCY",
        reason:
          "Keep both cited amounts and flag the one pound difference for finance follow-up",
      },
      [],
      { _id: "usr-maya", name: "Maya Patel" },
    );

    expect(resolved.targetProfile).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          total: 124849,
          status: "HUMAN_CONFIRMED",
          resolutionStatus: "HUMAN_PROVIDED",
          resolutionDecision: "ACCEPT_DISCREPANCY",
          sourceConflictNote: conflictNote,
        }),
        expect.objectContaining({
          total: 124848,
          status: "HUMAN_CONFIRMED",
          resolutionStatus: "HUMAN_PROVIDED",
          resolutionDecision: "ACCEPT_DISCREPANCY",
          sourceConflictNote: conflictNote,
        }),
      ]),
    );
    expect(validateProposalConsistency(resolved)).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "SOURCE_VALUE_CONFLICT" }),
      ]),
    );
  });

  it("deduplicates equivalent boundary events and guarantees a sourced end milestone", () => {
    const proposal = {
      ...proposalFixture(),
      project: {
        ...proposalFixture().project,
        startDate: {
          value: "2025-04-01",
          sourceRefs: [{ sourceUnitId: "source-start" }],
        },
        endDate: {
          value: "2026-03-31",
          sourceRefs: [{ sourceUnitId: "source-end" }],
        },
      },
      events: [
        {
          id: "event-grant-start",
          name: "Grant Period Start",
          startDate: "2025-04-01",
          endDate: "2025-04-01",
          sourceRefs: [{ sourceUnitId: "source-start" }],
        },
        {
          id: "event-commencement",
          name: "Commencement Date",
          startDate: "2025-04-01",
          endDate: "2025-04-01",
          sourceRefs: [{ sourceUnitId: "source-commencement" }],
        },
      ],
      planItems: [],
    };

    const normalized = normalizeProjectBoundaryMilestones(proposal);
    expect(normalized.events).toHaveLength(1);
    expect(normalized.events[0].sourceRefs).toHaveLength(2);
    expect(normalized.planItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Project completion",
          kind: "Milestone",
          startDate: "2026-03-31",
          endDate: "2026-03-31",
          dateBasis: "EXACT",
        }),
      ]),
    );
  });

  it("merges duplicate boundary obligations and inherits the project-date citation", () => {
    const proposal = {
      project: {
        startDate: {
          value: "2025-04-01",
          sourceRefs: [{ sourceUnitId: "source-start" }],
        },
        endDate: {
          value: "2026-03-31",
          sourceRefs: [{ sourceUnitId: "source-end" }],
        },
      },
      obligations: [
        {
          id: "grant-period",
          title: "Grant Period",
          type: "MILESTONE",
          startDate: "2025-04-01",
          endDate: "2026-03-31",
          sourceRefs: [{ sourceUnitId: "source-grant-period" }],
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
      events: [],
      planItems: [],
    };

    const normalized = normalizeProjectBoundaryMilestones(proposal);

    expect(normalized.obligations).toHaveLength(1);
    expect(normalized.obligations[0]).toEqual(
      expect.objectContaining({
        id: "grant-period",
        endDate: "2026-03-31",
        sourceRefs: expect.arrayContaining([
          expect.objectContaining({ sourceUnitId: "source-grant-period" }),
          expect.objectContaining({ sourceUnitId: "source-end" }),
        ]),
      }),
    );
  });

  it("reports validation paths using the original plan index", () => {
    const issues = validateProposalConsistency({
      ...proposalFixture(),
      project: {
        startDate: { value: "2025-04-01" },
        endDate: { value: "2026-03-31" },
      },
      planItems: [
        { id: "excluded", reviewStatus: "EXCLUDED", dependencyIds: [] },
        {
          id: "delivery",
          name: "Delivery",
          reviewStatus: "CONFIRMED",
          dateBasis: "USER_CONFIRMED",
          startDate: "2025-04-01",
          endDate: "2025-05-01",
          dependencyIds: ["missing"],
          sourceRefs: [],
        },
      ],
    });

    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "UNKNOWN_PLAN_DEPENDENCY",
          path: "planItems.1",
        }),
      ]),
    );
  });
});
