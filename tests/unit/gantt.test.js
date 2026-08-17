import { describe, expect, it } from "vitest";
import {
  buildTimelineTicks,
  getPlanStats,
  getTimelineWindow,
  hasPlanDates,
  positionPlanItem,
} from "../../src/lib/gantt.js";

describe("project Gantt helpers", () => {
  it("uses the current delivery window for an active project", () => {
    expect(
      getTimelineWindow({
        startDate: "2026-06-01",
        dueDate: "2026-09-30",
      }),
    ).toEqual({ start: "2026-08-03", end: "2026-09-30" });
  });

  it("keeps schedule bars inside the visible date range", () => {
    const position = positionPlanItem(
      {
        kind: "Deliverable",
        startDate: "2026-07-20",
        endDate: "2026-08-14",
      },
      "2026-08-03",
      "2026-09-30",
    );
    expect(position.left).toBe(0);
    expect(position.width).toBeGreaterThan(10);
    expect(position.clippedStart).toBe(true);
  });

  it("creates readable weekly ticks including the end date", () => {
    const ticks = buildTimelineTicks("2026-08-03", "2026-09-30");
    expect(ticks[0].label).toBe("3 Aug");
    expect(ticks.at(-1).value).toBe("2026-09-30");
    expect(ticks.at(-1).left).toBe(100);
  });

  it("reduces tick density for a full-year project plan", () => {
    const ticks = buildTimelineTicks("2025-04-01", "2026-03-31");
    expect(ticks.length).toBeLessThan(20);
    expect(ticks[0].value).toBe("2025-04-01");
    expect(ticks.at(-1).value).toBe("2026-03-31");
  });

  it("summarises milestones, dependencies and schedule attention", () => {
    expect(
      getPlanStats([
        {
          kind: "Workstream",
          status: "Complete",
          progress: 100,
          dependencyIds: [],
        },
        {
          kind: "Milestone",
          status: "At risk",
          progress: 40,
          dependencyIds: ["first"],
        },
      ]),
    ).toEqual({
      dependencies: 1,
      completed: 1,
      attention: 1,
      milestones: 1,
    });
  });

  it("does not position undated source-backed activities as timeline bars", () => {
    const item = {
      kind: "Activity",
      startDate: null,
      endDate: null,
      dateBasis: "HUMAN_REQUIRED",
    };

    expect(hasPlanDates(item)).toBe(false);
    expect(positionPlanItem(item, "2025-04-01", "2026-03-31")).toBeNull();
  });
});
