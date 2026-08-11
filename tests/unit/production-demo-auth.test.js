import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoPersonasEnabled } from "../../server/auth.mjs";
import { validateProductionEnvironment } from "../../server/environment.mjs";
import {
  contractUatEnabled,
  contractUatSynchronousProcessing,
} from "../../server/contract-runtime.mjs";

const keys = [
  "NODE_ENV",
  "MONGODB_URI",
  "ENABLE_ENTRA_AUTH",
  "ENABLE_DEMO_PERSONAS",
  "ENABLE_PRODUCTION_DEMO",
  "CONTRACT_PROCESSOR",
  "CONTRACT_ASSET_STORE",
  "ENABLE_CONTRACT_UAT",
  "ALLOW_UAT_SAMPLE_FILE_VALIDATION",
  "CONTRACT_UAT_SYNC_PROCESSING",
  "ENABLE_DURABLE_WORKFLOW",
  "ALLOW_BASIC_FILE_VALIDATION",
  "ENABLE_AGENT_FIXTURES",
  "R2_ENDPOINT",
  "R2_BUCKET",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "GEMINI_API_KEY",
];
let previous;

beforeEach(() => {
  previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    NODE_ENV: "production",
    MONGODB_URI: "mongodb://configured",
    ENABLE_ENTRA_AUTH: "false",
    ENABLE_DEMO_PERSONAS: "true",
    ENABLE_PRODUCTION_DEMO: "true",
    CONTRACT_PROCESSOR: "disabled",
  });
});

afterEach(() => {
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

describe("temporary production demo authentication", () => {
  it("allows personas only behind the explicit production demo switch", () => {
    expect(() => validateProductionEnvironment()).not.toThrow();
    expect(demoPersonasEnabled()).toBe(true);

    process.env.ENABLE_PRODUCTION_DEMO = "false";
    expect(demoPersonasEnabled()).toBe(false);
    expect(() => validateProductionEnvironment()).toThrow(
      /Microsoft Entra authentication must be enabled/,
    );
  });

  it("keeps contract intelligence disabled in the shared production demo", () => {
    process.env.CONTRACT_PROCESSOR = "gemini";

    expect(() => validateProductionEnvironment()).toThrow(
      /Contract intelligence must remain disabled in production demo mode/,
    );
  });

  it("allows an explicit sample-only contract UAT without Entra", () => {
    Object.assign(process.env, {
      CONTRACT_PROCESSOR: "gemini",
      CONTRACT_ASSET_STORE: "r2",
      ENABLE_CONTRACT_UAT: "true",
      ALLOW_UAT_SAMPLE_FILE_VALIDATION: "true",
      CONTRACT_UAT_SYNC_PROCESSING: "true",
      R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      R2_BUCKET: "sample-bucket",
      R2_ACCESS_KEY_ID: "sample-access-key",
      R2_SECRET_ACCESS_KEY: "sample-secret-key",
      GEMINI_API_KEY: "sample-gemini-key",
    });

    expect(contractUatEnabled()).toBe(true);
    expect(contractUatSynchronousProcessing()).toBe(true);
    expect(() => validateProductionEnvironment()).not.toThrow();
  });

  it("rejects UAT processing without the explicit sample-file validation acknowledgement", () => {
    Object.assign(process.env, {
      CONTRACT_PROCESSOR: "gemini",
      CONTRACT_ASSET_STORE: "r2",
      ENABLE_CONTRACT_UAT: "true",
      CONTRACT_UAT_SYNC_PROCESSING: "true",
      R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      R2_BUCKET: "sample-bucket",
      R2_ACCESS_KEY_ID: "sample-access-key",
      R2_SECRET_ACCESS_KEY: "sample-secret-key",
      GEMINI_API_KEY: "sample-gemini-key",
    });
    delete process.env.ALLOW_UAT_SAMPLE_FILE_VALIDATION;

    expect(() => validateProductionEnvironment()).toThrow(
      /sample-file validation acknowledgement/i,
    );
  });
});
