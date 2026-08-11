import { afterEach, describe, expect, it, vi } from "vitest";
import {
  uploadIssuedAsset,
  uploadUatContractAsset,
} from "../../src/lib/api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("private asset browser upload", () => {
  it("proxies small sample contracts through the authenticated UAT endpoint", async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ data: { _id: "asset-uat" } }),
    }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => "usr-maya"),
    });
    const file = new File(["contract"], "agreement.pdf", {
      type: "application/pdf",
    });

    await expect(
      uploadUatContractAsset(file, { ownerId: "import-uat-12345678" }),
    ).resolves.toEqual({ data: { _id: "asset-uat" } });

    expect(fetch).toHaveBeenCalledWith(
      "/api/assets/upload-uat-contract",
      expect.objectContaining({
        method: "POST",
        body: file,
        headers: expect.objectContaining({
          "content-type": "application/pdf",
          "x-file-name": "agreement.pdf",
          "x-owner-id": "import-uat-12345678",
          "x-user-id": "usr-maya",
        }),
      }),
    );
  });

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
