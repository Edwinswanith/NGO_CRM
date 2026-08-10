import { describe, expect, it } from "vitest";
import {
  prepareCompanyImport,
  normaliseWebsiteDomain,
} from "../../server/outreach-intelligence.mjs";
import { parseCompanyCsv } from "../../src/lib/company-csv.js";

describe("project outreach import safeguards", () => {
  it("parses quoted CSV cells and maps supported headings", () => {
    const rows = parseCompanyCsv(
      [
        "Company name,Company number,Website,Contact name,Contact email,Sector",
        '"North, Labs",08123456,https://www.north.example,Ada Stone,ada@north.example,"Health, care"',
      ].join("\n"),
    );

    expect(rows).toEqual([
      {
        companyName: "North, Labs",
        companyNumber: "08123456",
        website: "https://www.north.example",
        contactName: "Ada Stone",
        contactEmail: "ada@north.example",
        sector: "Health, care",
      },
    ]);
  });

  it("normalises website domains without treating paths as identity", () => {
    expect(normaliseWebsiteDomain("https://www.Example.org/team?q=1")).toBe(
      "example.org",
    );
    expect(normaliseWebsiteDomain("example.org/about")).toBe("example.org");
  });

  it("matches by company number, domain or contact email but never name alone", () => {
    const rows = prepareCompanyImport({
      rows: [
        { companyName: "Renamed company", companyNumber: "00998877" },
        { companyName: "Domain match", website: "https://match.example" },
        {
          companyName: "Email match",
          contactEmail: "OWNER@EMAIL.EXAMPLE",
        },
        { companyName: "Same Name Ltd" },
      ],
      organisations: [
        {
          _id: "org-number",
          name: "Original name",
          companyNumber: "00998877",
        },
        {
          _id: "org-domain",
          name: "Original domain",
          website: "https://www.match.example/about",
        },
        { _id: "org-name", name: "Same Name Ltd" },
      ],
      contacts: [
        {
          _id: "contact-email",
          organisationId: "org-email",
          email: "owner@email.example",
        },
      ],
      existingProjectLinks: [],
    });

    expect(rows.map((row) => [row.status, row.organisationId])).toEqual([
      ["MATCHED", "org-number"],
      ["MATCHED", "org-domain"],
      ["MATCHED", "org-email"],
      ["NEW", null],
    ]);
  });

  it("flags invalid email addresses, existing links and duplicates in one file", () => {
    const rows = prepareCompanyImport({
      rows: [
        { companyName: "Existing", companyNumber: "11223344" },
        { companyName: "Invalid", contactEmail: "not-an-email" },
        { companyName: "First", website: "duplicate.example" },
        { companyName: "Second", website: "https://duplicate.example/path" },
      ],
      organisations: [
        {
          _id: "org-existing",
          name: "Existing",
          companyNumber: "11223344",
        },
      ],
      contacts: [],
      existingProjectLinks: [{ organisationId: "org-existing" }],
    });

    expect(rows.map((row) => row.status)).toEqual([
      "ALREADY_LINKED",
      "INVALID",
      "NEW",
      "DUPLICATE",
    ]);
  });
});
