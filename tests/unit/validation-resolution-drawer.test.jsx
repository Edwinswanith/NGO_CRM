import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ValidationResolutionDrawer } from "../../src/components/ValidationResolutionDrawer.jsx";

const issue = {
  code: "MISSING_SOURCE_REFERENCE",
  severity: "BLOCKER",
  path: "obligations.25",
  message: "obligations.25 has no source reference",
};

const suggestion = {
  sourceUnitId: "source-match-funding",
  assetId: "asset-contract",
  locatorLabel: "Paragraph 154",
  excerpt:
    "The Recipient shall record in its financial reports the amount of Match Funding it receives including details of how it is used.",
  matchType: "EXACT",
  score: 1,
};

afterEach(cleanup);

describe("validation resolution drawer", () => {
  it("offers evidence, human-provided and exclusion decisions", () => {
    render(
      <ValidationResolutionDrawer
        open
        issue={issue}
        targetLabel="Record Match Funding in Financial Reports"
        targetValue=""
        suggestions={[suggestion]}
        loading={false}
        busy={false}
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    );

    expect(screen.getByRole("dialog", { name: /resolve validation item/i })).toBeInTheDocument();
    expect(screen.getByText("Paragraph 154")).toBeInTheDocument();
    expect(screen.getByLabelText(/Use suggested contract evidence/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Keep as human-provided information/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Exclude this unsupported item/i)).toBeInTheDocument();
  });

  it("submits the selected stored source and a reason", () => {
    const onSubmit = vi.fn();
    render(
      <ValidationResolutionDrawer
        open
        issue={issue}
        targetLabel="Record Match Funding in Financial Reports"
        targetValue=""
        suggestions={[suggestion]}
        loading={false}
        busy={false}
        onClose={() => {}}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Decision reason/i), {
      target: { value: "Clause 5.7 directly supports this obligation" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save resolution/i }));

    expect(onSubmit).toHaveBeenCalledWith({
      decision: "USE_SOURCE",
      path: "obligations.25",
      reason: "Clause 5.7 directly supports this obligation",
      sourceUnitId: "source-match-funding",
      value: undefined,
    });
  });

  it("records an explicit acknowledgement for a non-blocking warning", () => {
    const onSubmit = vi.fn();
    render(
      <ValidationResolutionDrawer
        open
        acknowledgementOnly
        issue={{
          code: "AMBIGUOUS_SOURCE_WORDING",
          severity: "REVIEW_REQUIRED",
          path: "sourceUnit.warning",
          message: "Confirm the intended wording",
        }}
        targetLabel="Confirm the intended wording"
        suggestions={[]}
        onClose={() => {}}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Decision reason/i), {
      target: { value: "Reviewed and recorded for follow-up with the funder" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save resolution/i }));
    expect(onSubmit).toHaveBeenCalledWith({
      code: "AMBIGUOUS_SOURCE_WORDING",
      decision: "ACKNOWLEDGE",
      path: "sourceUnit.warning",
      reason: "Reviewed and recorded for follow-up with the funder",
      sourceUnitId: undefined,
      value: undefined,
    });
  });
});
