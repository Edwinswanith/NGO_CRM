import PDFDocument from "pdfkit";
import { describe, expect, it } from "vitest";
import { parseAssetBuffer } from "../../server/document-parsers.mjs";

function createPdf(text) {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ autoFirstPage: true });
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("error", reject);
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.text(text);
    document.end();
  });
}

describe("PDF contract parsing", () => {
  it("extracts page text through the lazily loaded PDF runtime", async () => {
    const buffer = await createPdf(
      "Project delivery starts 1 April 2025 and ends 31 March 2026.",
    );

    const parsed = await parseAssetBuffer(
      {
        _id: "asset-pdf-runtime",
        mimeType: "application/pdf",
      },
      buffer,
    );

    expect(parsed.pages).toHaveLength(1);
    expect(parsed.pages[0].text).toContain("Project delivery starts");
    expect(parsed.sourceAccounting).toMatchObject({
      complete: true,
      sourcePageCount: 1,
      parsedPageCount: 1,
    });
  });
});
