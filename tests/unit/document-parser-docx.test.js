import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parseAssetBuffer } from "../../server/document-parsers.mjs";

const agreementPath =
  "/Users/edwinswanith/Downloads/UKSPF 2025-2026 Grant Agreement - Medilink Midlands Limited (1).docx";
const docxMime =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe.skipIf(!fs.existsSync(agreementPath))(
  "DOCX embedded source extraction",
  () => {
    it("extracts every embedded Office package, including an Outlook clarification", async () => {
      const parsed = await parseAssetBuffer(
        {
          _id: "asset-grant-agreement",
          name: "grant-agreement.docx",
          mimeType: docxMime,
        },
        fs.readFileSync(agreementPath),
      );

      expect(parsed.embeddedDocuments.length).toBe(6);
      expect(parsed.embeddedDocuments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ mimeType: docxMime }),
          expect.objectContaining({
            mimeType:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
          expect.objectContaining({
            mimeType: "application/vnd.ms-outlook",
            blocks: expect.arrayContaining([
              expect.objectContaining({
                text: expect.stringMatching(/40,500[\s\S]*other costs/i),
              }),
            ]),
          }),
        ]),
      );
      expect(parsed.sourceAccounting).toMatchObject({
        complete: true,
        embeddedObjectCount: 6,
        parsedEmbeddedObjectCount: 6,
        unreadableEmbeddedObjectCount: 0,
      });
      expect(parsed.sourceAccounting.embeddedObjects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            status: "EXTRACTED",
            mimeType: "application/vnd.ms-outlook",
          }),
        ]),
      );
    });
  },
);
