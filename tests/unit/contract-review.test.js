import { describe, expect, it } from "vitest";
import { summarizeRequiredProjectFields } from "../../src/lib/contract-review.js";

describe("contract review summary", () => {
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
});
