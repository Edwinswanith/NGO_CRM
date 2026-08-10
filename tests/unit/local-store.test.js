import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";
import {
  isLocalAsset,
  localStoreEnabled,
  readLocalAsset,
  removeLocalAsset,
  saveLocalAsset,
} from "../../server/local-store.mjs";

const previous = {
  CONTRACT_STORAGE: process.env.CONTRACT_STORAGE,
  LOCAL_STORE_DIR: process.env.LOCAL_STORE_DIR,
};
const temporaryRoots = [];

afterEach(async () => {
  if (previous.CONTRACT_STORAGE === undefined)
    delete process.env.CONTRACT_STORAGE;
  else process.env.CONTRACT_STORAGE = previous.CONTRACT_STORAGE;
  if (previous.LOCAL_STORE_DIR === undefined)
    delete process.env.LOCAL_STORE_DIR;
  else process.env.LOCAL_STORE_DIR = previous.LOCAL_STORE_DIR;
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("local contract asset store", () => {
  it("round-trips local assets without making the storage path part of the record", async () => {
    const root = await mkdtemp(
      path.join(os.tmpdir(), "connected-growth-local-"),
    );
    temporaryRoots.push(root);
    process.env.CONTRACT_STORAGE = "local";
    process.env.LOCAL_STORE_DIR = root;
    const asset = {
      _id: "asset-local-store-test",
      name: "agreement.pdf",
      storageProvider: "local",
    };
    const content = Buffer.from("local contract fixture");

    assert.equal(localStoreEnabled(), true);
    assert.equal(isLocalAsset(asset), true);
    await saveLocalAsset(asset, content);
    assert.deepEqual(await readLocalAsset(asset), content);
    await removeLocalAsset(asset);
    await assert.rejects(() => readLocalAsset(asset));
  });
});
