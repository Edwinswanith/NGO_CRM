import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createR2Store, r2ObjectKey } from "../../server/r2-store.mjs";

describe("Cloudflare R2 asset storage", () => {
  it("isolates Connected Growth objects inside the shared bucket", () => {
    expect(r2ObjectKey("contracts/import-1/source/agreement.docx")).toBe(
      "connected-growth-platform/contracts/import-1/source/agreement.docx",
    );
    expect(() => r2ObjectKey("../mediscript/private.txt")).toThrow(
      /valid R2 object path/,
    );
  });

  it("issues private uploads and supports validated reads and deletion", async () => {
    const sent = [];
    const client = {
      send: vi.fn(async (command) => {
        sent.push(command);
        if (command.constructor.name === "HeadObjectCommand")
          return { ContentLength: 12, ContentType: "application/pdf" };
        if (command.constructor.name === "GetObjectCommand")
          return { Body: Readable.from([Buffer.from("contract pdf")]) };
        return {};
      }),
    };
    const sign = vi.fn(async (_client, command) => {
      expect(command.input.Bucket).toBe("demo-bucket");
      return `https://r2.example/${command.input.Key}`;
    });
    const store = createR2Store({
      bucket: "demo-bucket",
      client,
      sign,
    });

    const uploadUrl = await store.issueUpload({
      pathname:
        "connected-growth-platform/contracts/import-1/source/agreement.pdf",
      mimeType: "application/pdf",
    });
    expect(uploadUrl).toContain("agreement.pdf");
    expect(await store.head("connected-growth-platform/file.pdf")).toEqual({
      size: 12,
      mimeType: "application/pdf",
    });
    expect(
      await store.read("connected-growth-platform/file.pdf", 1024),
    ).toEqual(Buffer.from("contract pdf"));
    await store.remove("connected-growth-platform/file.pdf");

    expect(sent.map((command) => command.constructor.name)).toEqual([
      "HeadObjectCommand",
      "GetObjectCommand",
      "DeleteObjectCommand",
    ]);
  });
});
