import { describe, expect, it } from "vitest";
import {
  buildReschedulePreview,
  calculateCriticalPath,
  evaluateEventCompletion,
} from "../../server/delivery-intelligence.mjs";

describe("connected delivery rules", () => {
  const plan = [
    {
      id: "discovery",
      name: "Discovery",
      startDate: "2026-08-03",
      endDate: "2026-08-07",
      dependencyIds: [],
    },
    {
      id: "delivery",
      name: "Delivery",
      startDate: "2026-08-10",
      endDate: "2026-08-21",
      dependencyIds: ["discovery"],
    },
    {
      id: "review",
      name: "Review",
      startDate: "2026-08-24",
      endDate: "2026-08-25",
      dependencyIds: ["delivery"],
    },
  ];

  it("identifies the project critical path", () => {
    expect(calculateCriticalPath(plan)).toEqual([
      "discovery",
      "delivery",
      "review",
    ]);
  });

  it("previews dependent shifts without mutating the original plan", () => {
    const preview = buildReschedulePreview(plan, {
      itemId: "discovery",
      startDate: "2026-08-05",
      endDate: "2026-08-09",
      shiftDependants: true,
    });

    expect(preview.changes.map((item) => item.id)).toEqual([
      "discovery",
      "delivery",
      "review",
    ]);
    expect(plan[0].startDate).toBe("2026-08-03");
  });

  it("blocks event verification when attendance or required evidence is missing", () => {
    const result = evaluateEventCompletion(
      {
        ownerId: "usr-sam",
        startDate: "2026-08-04",
        venue: "Birmingham",
        status: "DELIVERED",
        evidenceRequirements: ["PHOTO", "ATTENDANCE"],
      },
      { attended: null },
      [{ type: "PHOTO", status: "Verified" }],
    );

    expect(result.ready).toBe(false);
    expect(result.blockers).toContain("Record the confirmed attendance total");
    expect(result.blockers).toContain("Upload and verify ATTENDANCE evidence");
  });
});
