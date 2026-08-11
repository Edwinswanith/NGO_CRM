import { afterEach, describe, expect, it } from "vitest";
import { MalwareScanAdapter } from "../../server/assets.mjs";

const keys = [
  "NODE_ENV",
  "ENABLE_PRODUCTION_DEMO",
  "ENABLE_DEMO_PERSONAS",
  "ENABLE_ENTRA_AUTH",
  "ENABLE_CONTRACT_UAT",
  "ALLOW_UAT_SAMPLE_FILE_VALIDATION",
  "MALWARE_SCANNER_URL",
];
const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

describe("sample contract UAT validation", () => {
  it("marks explicit UAT sample uploads clean without claiming malware scanning", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      ENABLE_PRODUCTION_DEMO: "true",
      ENABLE_DEMO_PERSONAS: "true",
      ENABLE_ENTRA_AUTH: "false",
      ENABLE_CONTRACT_UAT: "true",
      ALLOW_UAT_SAMPLE_FILE_VALIDATION: "true",
    });
    delete process.env.MALWARE_SCANNER_URL;

    await expect(new MalwareScanAdapter().scan({})).resolves.toEqual({
      status: "CLEAN",
      provider: "sample-contract-uat-validation",
    });
  });
});
