import { describe, expect, it } from "vitest";
import {
  planReviewInitialValues,
  summarizeRequiredProjectFields,
} from "../../src/lib/contract-review.js";

describe("contract review", () => {
  it("does not count hidden extraction metadata as a visible core-field blocker", () => {
    const summary = summarizeRequiredProjectFields(
      {
        name: { status: "EXPLICIT", sourceRefs: [{}] },
        managerId: { status: "EXPLICIT", sourceRefs: [{}] },
        reportingToId: { status: "EXPLICIT", sourceRefs: [] },
        managerRole: { status: "CONFLICT", sourceRefs: [{}] },
        reportingLine: { status: "MISSING", sourceRefs: [] },
      },
      ["name", "managerId", "reportingToId"],
    );

    expect(summary).toEqual({ missing: 0, conflicts: 0, sources: 2 });
  });

  it("does not invent project-wide dates for an undated plan activity", () => {
    expect(
      planReviewInitialValues(
        {
          name: "Prepare engagement plan",
          workstream: "Mobilisation",
          startDate: null,
          endDate: null,
          dependencyIds: [],
          reviewStatus: "REVIEW_REQUIRED",
        },
        "usr-maya",
      ),
    ).toEqual(
      expect.objectContaining({
        ownerId: "usr-maya",
        startDate: "",
        endDate: "",
        decision: "CONFIRMED",
      }),
    );
  });
});
