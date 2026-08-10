import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => {
  throw new Error("simulated unavailable PDF runtime");
});

describe("document parser runtime isolation", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("loads non-PDF parser helpers without initializing PDF.js", async () => {
    const { parsedPackageText } =
      await import("../../server/document-parsers.mjs");

    expect(
      parsedPackageText([
        {
          assetId: "asset-docx",
          blocks: [{ paragraph: 1, text: "Project starts 1 April 2025" }],
        },
      ]),
    ).toContain("Project starts 1 April 2025");
  });
});
