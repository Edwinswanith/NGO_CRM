import { describe, expect, it } from "vitest";
import {
  getCriticalPathProjection,
  normalizePlanOwnership,
} from "../../server/delivery-intelligence.mjs";

const scheduledItems = [
  {
    id: "mobilise",
    startDate: "2025-04-01",
    endDate: "2025-04-05",
    dependencyIds: [],
  },
  {
    id: "deliver",
    startDate: "2025-04-06",
    endDate: "2025-04-20",
    dependencyIds: ["mobilise"],
  },
];

describe("critical path readiness", () => {
  it("does not claim a critical path before a human-approved baseline exists", () => {
    expect(getCriticalPathProjection(scheduledItems, null)).toEqual({
      status: "NOT_BASELINED",
      ids: [],
    });
  });

  it("calculates the path only for a complete baselined schedule", () => {
    expect(
      getCriticalPathProjection(scheduledItems, {
        version: 1,
        items: scheduledItems,
      }),
    ).toEqual({
      status: "CALCULATED",
      ids: ["mobilise", "deliver"],
    });
  });

  it("does not calculate from incomplete dates or unknown dependencies", () => {
    expect(
      getCriticalPathProjection([{ ...scheduledItems[1], startDate: null }], {
        version: 1,
      }),
    ).toEqual({ status: "INCOMPLETE_SCHEDULE", ids: [] });
    expect(
      getCriticalPathProjection(
        [{ ...scheduledItems[1], dependencyIds: ["missing"] }],
        { version: 1 },
      ),
    ).toEqual({ status: "INCOMPLETE_SCHEDULE", ids: [] });
  });
});

describe("contract plan ownership", () => {
  it("removes legacy manager fallbacks while preserving explicit assignments", () => {
    const project = { managerId: "usr-edwin" };
    expect(
      normalizePlanOwnership(
        {
          id: "legacy-contract-row",
          contractId: "contract-one",
          ownerId: "usr-edwin",
          ownerRole: "Innovation Adviser",
        },
        project,
      ),
    ).toMatchObject({
      ownerId: null,
      ownerAssignmentBasis: "LEGACY_AUTO_REMOVED",
      ownerRole: "Innovation Adviser",
    });
    expect(
      normalizePlanOwnership(
        {
          id: "reviewed-row",
          contractId: "contract-one",
          ownerId: "usr-edwin",
          ownerAssignmentBasis: "HUMAN_ASSIGNED",
        },
        project,
      ).ownerId,
    ).toBe("usr-edwin");
  });
});
