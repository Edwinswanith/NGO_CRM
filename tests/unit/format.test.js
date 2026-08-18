import { describe, expect, it } from "vitest";
import {
  daysUntil,
  formatDate,
  initials,
  labelFor,
  plural,
} from "../../src/lib/format.js";

describe("format helpers", () => {
  it("formats UK-facing dates consistently", () =>
    expect(formatDate("2026-08-14")).toBe("14 Aug 2026"));
  it("calculates days from the prototype baseline", () =>
    expect(daysUntil("2026-08-14", new Date("2026-08-03T00:00:00Z"))).toBe(11));
  it("creates accessible initials", () =>
    expect(initials("Maya Patel")).toBe("MP"));
  it("uses singular and plural labels", () => {
    expect(plural(1, "task")).toBe("1 task");
    expect(plural(2, "task")).toBe("2 tasks");
  });
  it("converts data keys to labels", () =>
    expect(labelFor("relationshipOwner")).toBe("Relationship owner"));
});
