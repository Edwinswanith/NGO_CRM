import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_GEMINI_MODEL,
  geminiModelFor,
  geminiStructuredConfig,
} from "../../server/gemini-model-config.mjs";

const environmentKeys = [
  "GEMINI_EXTRACT_MODEL",
  "GEMINI_PLANNING_MODEL",
  "GEMINI_REVIEW_MODEL",
  "GEMINI_THINKING_LEVEL",
];
const previousEnvironment = Object.fromEntries(
  environmentKeys.map((key) => [key, process.env[key]]),
);

afterEach(() => {
  for (const key of environmentKeys) {
    if (previousEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnvironment[key];
  }
});

describe("Gemini model configuration", () => {
  it("uses Gemini 3.6 Flash throughout the contract pipeline by default", () => {
    for (const key of environmentKeys) delete process.env[key];

    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-3.6-flash");
    expect(geminiModelFor("extract")).toBe("gemini-3.6-flash");
    expect(geminiModelFor("planning")).toBe("gemini-3.6-flash");
    expect(geminiModelFor("review")).toBe("gemini-3.6-flash");
  });

  it("supports separate model overrides without silently reverting planning", () => {
    process.env.GEMINI_EXTRACT_MODEL = "extract-model";
    process.env.GEMINI_PLANNING_MODEL = "planning-model";
    process.env.GEMINI_REVIEW_MODEL = "review-model";

    expect(geminiModelFor("extract")).toBe("extract-model");
    expect(geminiModelFor("planning")).toBe("planning-model");
    expect(geminiModelFor("review")).toBe("review-model");
  });

  it("uses thinking levels supported by Gemini 3.6 and omits deprecated tuning", () => {
    const config = geminiStructuredConfig({
      schema: { type: "object", properties: {} },
      maxOutputTokens: 4096,
      thinkingLevel: "medium",
    });

    expect(config).toMatchObject({
      maxOutputTokens: 4096,
      responseMimeType: "application/json",
      thinkingConfig: { thinkingLevel: "medium" },
    });
    expect(config.responseJsonSchema).toEqual({
      type: "object",
      properties: {},
    });
    expect(config).not.toHaveProperty("temperature");
    expect(config).not.toHaveProperty("topP");
    expect(config).not.toHaveProperty("topK");
    expect(config.thinkingConfig).not.toHaveProperty("thinkingBudget");
  });
});
