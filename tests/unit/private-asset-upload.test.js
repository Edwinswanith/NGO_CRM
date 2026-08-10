import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadIssuedAsset } from "../../src/lib/api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("private asset browser upload", () => {
  it("uses a short-lived R2 PUT URL without exposing server credentials", async () => {
    const fetch = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const file = new File(["contract"], "agreement.pdf", {
      type: "application/pdf",
    });
    const pathname =
      "connected-growth-platform/contracts/import-1/source/agreement.pdf";

    await expect(
      uploadIssuedAsset(file, {
        storageProvider: "r2",
        uploadUrl: "https://r2.example/presigned-upload",
        pathname,
      }),
    ).resolves.toBe(pathname);

    expect(fetch).toHaveBeenCalledWith(
      "https://r2.example/presigned-upload",
      expect.objectContaining({
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: file,
      }),
    );
  });

  it("surfaces a failed R2 upload before completion is requested", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false })),
    );
    const file = new File(["contract"], "agreement.pdf", {
      type: "application/pdf",
    });

    await expect(
      uploadIssuedAsset(file, {
        storageProvider: "r2",
        uploadUrl: "https://r2.example/presigned-upload",
        pathname: "connected-growth-platform/contracts/agreement.pdf",
      }),
    ).rejects.toThrow(/Cloudflare storage/);
  });
});
