// @vitest-environment node

import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAssetRouter } from "../../server/assets.mjs";

const environmentKeys = [
  "NODE_ENV",
  "ENABLE_PRODUCTION_DEMO",
  "ENABLE_DEMO_PERSONAS",
  "ENABLE_ENTRA_AUTH",
  "ENABLE_CONTRACT_UAT",
  "CONTRACT_ASSET_STORE",
  "R2_ENDPOINT",
  "R2_BUCKET",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
];
let previousEnvironment;

beforeEach(() => {
  previousEnvironment = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, {
    NODE_ENV: "production",
    ENABLE_PRODUCTION_DEMO: "true",
    ENABLE_DEMO_PERSONAS: "true",
    ENABLE_ENTRA_AUTH: "false",
    ENABLE_CONTRACT_UAT: "true",
    CONTRACT_ASSET_STORE: "r2",
    R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
    R2_BUCKET: "sample-bucket",
    R2_ACCESS_KEY_ID: "sample-access-key",
    R2_SECRET_ACCESS_KEY: "sample-secret-key",
  });
});

afterEach(() => {
  for (const key of environmentKeys) {
    if (previousEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnvironment[key];
  }
});

describe("sample contract UAT upload endpoint", () => {
  it("validates and stores a small sample file through the server", async () => {
    const insertedAssets = [];
    const collections = {
      users: {
        findOne: vi.fn(async () => ({
          _id: "usr-maya",
          role: "programme_manager",
        })),
      },
      assets: {
        countDocuments: vi.fn(async () => 0),
        insertOne: vi.fn(async (asset) => insertedAssets.push(asset)),
      },
      auditEvents: { insertOne: vi.fn(async () => {}) },
    };
    const db = {
      collection: vi.fn((name) => collections[name]),
    };
    const scanner = {
      scan: vi.fn(async () => ({
        status: "CLEAN",
        provider: "sample-contract-uat-validation",
      })),
    };
    const r2Store = {
      put: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    };
    const app = express();
    app.use(
      createAssetRouter(db, scanner, {
        r2Store,
      }),
    );

    const response = await request(app)
      .post("/assets/upload-uat-contract")
      .set("x-user-id", "usr-maya")
      .set("x-owner-id", "import-uat-12345678")
      .set("x-file-name", encodeURIComponent("sample.pdf"))
      .set("content-type", "application/pdf")
      .send("%PDF-1.4\n%%EOF");

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      name: "sample.pdf",
      storageProvider: "r2",
      quarantineStatus: "CLEAN",
      uatSampleOnly: true,
      scan: { provider: "sample-contract-uat-validation" },
    });
    expect(r2Store.put).toHaveBeenCalledOnce();
    expect(insertedAssets).toHaveLength(1);
    expect(insertedAssets[0].retentionExpiresAt).toBeInstanceOf(Date);
  });
});
