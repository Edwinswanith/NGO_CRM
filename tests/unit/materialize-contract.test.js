import { describe, expect, it } from "vitest";
import {
  buildContractControlRecords,
  buildFinancialSummaryRecords,
} from "../../server/materialize-contract.mjs";

describe("contract materialisation projections", () => {
  it("creates quarterly finance rows from the approved target profile", () => {
    const rows = buildFinancialSummaryRecords({
      proposal: {
        finance: {
          contractValue: 104000,
          approvedBudget: 104000,
          currency: "GBP",
          sourceRefs: [{ sourceUnitId: "annual-grant" }],
        },
        targetProfile: [
          {
            metricType: "FINANCE",
            metric: "Available Grant",
            status: "HUMAN_CONFIRMED",
            periods: [
              { label: "Q1", targetValue: 26087 },
              { label: "Q2", targetValue: 26087 },
              { label: "Q3", targetValue: 26087 },
              { label: "Q4", targetValue: 26087 },
            ],
            sourceRefs: [{ sourceUnitId: "quarterly-grant" }],
          },
        ],
      },
      importId: "import-test",
      contractId: "contract-test",
      projectId: "project-test",
      actorId: "usr-maya",
      now: new Date("2026-08-18T00:00:00.000Z"),
    });

    expect(rows).toHaveLength(5);
    expect(rows.slice(1).map((row) => [row.period, row.budget])).toEqual([
      ["Q1", 26087],
      ["Q2", 26087],
      ["Q3", 26087],
      ["Q4", 26087],
    ]);
  });

  it("does not materialise a control deliberately excluded in coverage review", () => {
    const rows = buildContractControlRecords({
      proposal: {
        coverage: [
          {
            clause: "UKSPF Third-Party Evaluation",
            status: "EXCLUDED",
            sourceRefs: [{ sourceUnitId: "truncated-evaluation-clause" }],
          },
        ],
        contractControls: [
          {
            title: "UKSPF Third-Party Evaluation",
            sourceRefs: [{ sourceUnitId: "truncated-evaluation-clause" }],
          },
          {
            title: "Quarterly reporting",
            sourceRefs: [{ sourceUnitId: "quarterly-reporting-clause" }],
          },
        ],
      },
      importId: "import-test",
      contractId: "contract-test",
      projectId: "project-test",
      actorId: "usr-maya",
      now: new Date("2026-08-18T00:00:00.000Z"),
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: "Quarterly reporting",
      status: "CONFIRMED",
    });
  });
});
