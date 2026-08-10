import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoPersonasEnabled } from "../../server/auth.mjs";
import { validateProductionEnvironment } from "../../server/environment.mjs";

const keys = [
  "NODE_ENV",
  "MONGODB_URI",
  "ENABLE_ENTRA_AUTH",
  "ENABLE_DEMO_PERSONAS",
  "ENABLE_PRODUCTION_DEMO",
  "CONTRACT_PROCESSOR",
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
});
