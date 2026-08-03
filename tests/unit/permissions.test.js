import { describe, expect, it } from "vitest";
import { can } from "../../server/catalog.mjs";
import { canWrite } from "../../src/lib/permissions.js";

describe("role permissions", () => {
  it("allows programme managers to manage connected delivery", () =>
    expect(can("programme_manager", "write", "projects")).toBe(true));
  it("allows membership managers to renew memberships", () =>
    expect(can("membership_manager", "write", "memberships")).toBe(true));
  it("prevents membership managers from changing automations", () =>
    expect(can("membership_manager", "write", "automations")).toBe(false));
  it("allows impact officers to verify evidence and approve reports", () => {
    expect(can("impact_officer", "write", "evidence")).toBe(true);
    expect(can("impact_officer", "write", "reports")).toBe(true);
  });
  it("allows platform administrators to manage all resources", () =>
    expect(can("platform_admin", "write", "automations")).toBe(true));
  it("keeps the client controls aligned with API permissions", () => {
    expect(canWrite({ role: "membership_manager" }, "memberships")).toBe(true);
    expect(canWrite({ role: "membership_manager" }, "projects")).toBe(false);
    expect(canWrite({ role: "events_manager" }, "campaigns")).toBe(true);
  });
});
