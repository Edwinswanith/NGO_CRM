import { describe, expect, it } from "vitest";
import { buildWorkbookProjection } from "../../server/workbook-service.mjs";
import { buildReportSnapshot } from "../../server/report-snapshots.mjs";
import {
  buildWorkbookBuffer,
  inspectWorkbookBuffer,
  validateWorkbookProjection,
} from "../../server/workbook-export.mjs";

const fixture = {
  project: {
    _id: "proj-1",
    name: "Founder Growth Programme",
    progress: 40,
    startDate: "2026-04-01",
    dueDate: "2027-03-31",
  },
  obligations: [
    {
      _id: "obl-events",
      type: "EVENT",
      title: "Deliver ten events",
      target: { value: 10, unit: "events" },
      status: "In progress",
    },
  ],
  planItems: [
    {
      _id: "plan-1",
      name: "Event delivery",
      status: "In progress",
      progress: 40,
    },
  ],
  events: [
    {
      _id: "event-1",
      name: "Founder forum",
      status: "VERIFIED_COMPLETE",
      startDate: "2026-06-01",
    },
    {
      _id: "event-2",
      name: "Investor clinic",
      status: "SCHEDULED",
      startDate: "2026-09-01",
    },
  ],
  attendance: [
    { eventId: "event-1", registrations: 55, attended: 43, noShows: 12 },
  ],
  outputs: [{ _id: "out-1", code: "EV01", quantity: 1, status: "Verified" }],
  evidence: [{ _id: "ev-1", projectId: "proj-1", status: "Verified" }],
  finance: [
    { _id: "fin-1", status: "Approved", budget: 100000, actual: 42000 },
  ],
};

describe("workbook and report projections", () => {
  it("derives workbook KPIs from normalized records", () => {
    const workbook = buildWorkbookProjection(fixture);

    expect(workbook.summary.eventsTarget).toBe(10);
    expect(workbook.summary.eventsDelivered).toBe(1);
    expect(workbook.summary.attended).toBe(43);
    expect(workbook.sheets.some((sheet) => sheet.id === "events")).toBe(true);
  });

  it("exports validated dynamic and Medilink workbook adapters", async () => {
    const workbook = buildWorkbookProjection(fixture);
    for (const adapter of ["dynamic-v1", "medilink-ukspf-v1"]) {
      const buffer = await buildWorkbookBuffer(workbook, { adapter });
      const inspection = await inspectWorkbookBuffer(buffer);
      expect(inspection.errors).toEqual([]);
      expect(inspection.externalLinks).toEqual([]);
      expect(inspection.sheetNames).toContain(
        adapter === "dynamic-v1" ? "Project Summary" : "Performance Summary",
      );
    }
  });

  it("rejects unreconciled totals and rows without source identities", () => {
    const workbook = buildWorkbookProjection(fixture);
    const summarySheet = workbook.sheets.find(
      (sheet) => sheet.id === "summary",
    );
    summarySheet.rows[0].attended = 999;
    const eventSheet = workbook.sheets.find((sheet) => sheet.id === "events");
    eventSheet.rows.push({ name: "Untraceable event", status: "SCHEDULED" });

    expect(validateWorkbookProjection(workbook)).toEqual(
      expect.arrayContaining([
        "Attendance total does not reconcile",
        expect.stringMatching(/has no source ID/),
      ]),
    );
  });

  it("builds an immutable fact pack without participant PII", () => {
    const snapshot = buildReportSnapshot({
      ...fixture,
      attendance: [
        ...fixture.attendance,
        {
          _id: "attendance-future",
          eventId: "event-2",
          attended: 99,
        },
      ],
      participants: [
        {
          eventId: "event-1",
          name: "Private Person",
          email: "private@example.test",
        },
      ],
      report: {
        _id: "report-1",
        reportingPeriod: "Q2 2026",
        audience: "Funder",
      },
      asOf: "2026-08-03",
    });

    expect(JSON.stringify(snapshot)).not.toContain("Private Person");
    expect(JSON.stringify(snapshot)).not.toContain("private@example.test");
    expect(
      snapshot.facts.every((fact) => fact.sourceRecordIds.length > 0),
    ).toBe(true);
    expect(
      snapshot.facts.find((fact) => fact.key === "events.delivered")?.value,
    ).toBe(1);
    expect(
      snapshot.facts.find((fact) => fact.key === "attendance.total")?.value,
    ).toBe(43);
  });
});
