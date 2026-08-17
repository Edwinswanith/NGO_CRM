import { describe, expect, it } from "vitest";
import {
  applyValidationResolution,
  suggestValidationSources,
} from "../../server/contract-validation-resolution.mjs";
import { verifySourceBackedProposal } from "../../server/contract-agent-pipeline.mjs";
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
    expect(
      verifySourceBackedProposal(resolved, [sourceUnit]),
    ).not.toEqual(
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
    expect(
      verifySourceBackedProposal(excluded, [sourceUnit]),
    ).not.toEqual(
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
});
