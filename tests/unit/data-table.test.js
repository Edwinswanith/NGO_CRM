import { describe, expect, it } from "vitest";
import { dataTableRowKey } from "../../src/components/DataTable.jsx";

describe("data table row identity", () => {
  it("keeps repeated validation codes unique by path", () => {
    expect(
      dataTableRowKey(
        { code: "UNKNOWN_PLAN_DEPENDENCY", path: "planItems.1" },
        0,
      ),
    ).not.toBe(
      dataTableRowKey(
        { code: "UNKNOWN_PLAN_DEPENDENCY", path: "planItems.4" },
        1,
      ),
    );
  });
});
