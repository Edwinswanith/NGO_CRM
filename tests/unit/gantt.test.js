import { describe, expect, it } from "vitest";
import {
  buildTimelineTicks,
  getPlanStats,
  getPlanEvidenceStats,
  getTimelineWindow,
  hasPlanDates,
  isDateWithinWindow,
  planDateEvidence,
  positionPlanItem,
  runtimeToday,
  scheduleHealthLabel,
} from "../../src/lib/gantt.js";

describe("project Gantt helpers", () => {
  it("uses the current delivery window for an active project", () => {
    expect(
      getTimelineWindow(
        {
          startDate: "2026-06-01",
          dueDate: "2026-09-30",
        },
        "2026-08-03",
      ),
    ).toEqual({ start: "2026-08-03", end: "2026-09-30" });
  });

  it("uses an injected clock instead of a fixed demo date", () => {
    expect(runtimeToday(new Date("2027-02-04T17:00:00.000Z"))).toBe(
      "2027-02-04",
    );
    expect(isDateWithinWindow("2026-08-03", "2026-08-01", "2026-08-31")).toBe(
      true,
    );
    expect(isDateWithinWindow("2026-09-01", "2026-08-01", "2026-08-31")).toBe(
      false,
    );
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

  it("does not call a new unstarted plan healthy", () => {
    expect(
      scheduleHealthLabel(
        [
          {
            kind: "Activity",
            status: "Planned",
            progress: 0,
            dependencyIds: [],
          },
        ],
        null,
      ),
    ).toEqual({ label: "Schedule not started", tone: "neutral" });
  });

  it("distinguishes contractual, derived, confirmed and unsupported dates", () => {
    const project = { startDate: "2025-04-01", dueDate: "2026-03-31" };
    const exact = {
      startDate: "2025-04-01",
      endDate: "2026-03-31",
      dateBasis: "EXACT",
      sourceRefs: [
        { excerpt: "Delivery runs from 1 April 2025 to 31 March 2026." },
      ],
    };
    const derived = {
      startDate: "2025-04-01",
      endDate: "2026-03-31",
      dateBasis: "EXACT",
      sourceRefs: [{ excerpt: "Provide mentoring support." }],
    };
    const confirmed = {
      startDate: "2025-06-01",
      endDate: "2025-08-31",
      dateBasis: "USER_CONFIRMED",
      sourceRefs: [],
    };
    const unsupported = {
      startDate: "2025-07-01",
      endDate: "2025-09-30",
      dateBasis: "EXACT",
      sourceRefs: [{ excerpt: "Deliver workshops." }],
    };

    expect(planDateEvidence(exact, project)).toMatchObject({
      basis: "EXACT",
      label: "Contract date",
      trustworthy: true,
    });
    expect(planDateEvidence(derived, project)).toMatchObject({
      basis: "PROJECT_PERIOD_DERIVED",
      label: "Derived from project period",
      trustworthy: true,
      requiresConfirmation: true,
    });
    expect(planDateEvidence(confirmed, project)).toMatchObject({
      basis: "USER_CONFIRMED",
      label: "Human confirmed",
      trustworthy: true,
    });
    expect(planDateEvidence(unsupported, project)).toMatchObject({
      basis: "UNSUPPORTED",
      label: "Date evidence missing",
      trustworthy: false,
    });
    expect(
      getPlanEvidenceStats([exact, derived, confirmed, unsupported], project),
    ).toEqual({
      contractual: 1,
      derived: 1,
      confirmed: 1,
      unscheduled: 1,
      sourceBackedDependencies: 0,
      humanConfirmedDependencies: 0,
    });
  });
});
