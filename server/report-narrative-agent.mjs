import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import {
  geminiModelFor,
  geminiStructuredConfig,
} from "./gemini-model-config.mjs";

export const REPORT_NARRATIVE_PROMPT_VERSION = "report-claims-v1";

export async function generateReportNarratives(db, report, snapshot) {
  if (process.env.ENABLE_REPORT_AI !== "true") return null;
  if (!process.env.GEMINI_API_KEY)
    throw new Error("GEMINI_API_KEY is not configured");
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      claims: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            factKey: {
              type: "string",
              enum: snapshot.facts.map((fact) => fact.key),
            },
            text: { type: "string" },
          },
          required: ["factKey", "text"],
        },
      },
    },
    required: ["claims"],
  };
  const model =
    process.env.GEMINI_REPORT_MODEL ||
    geminiModelFor("review");
  const factPack = snapshot.facts.map((fact) => ({
    key: fact.key,
    label: fact.label,
    value: fact.value,
    unit: fact.unit,
  }));
  const prompt = `Write one concise factual report claim for every supplied fact. You have no access to the contract or database and must not add causes, comparisons, names, forecasts or values. Preserve each value and unit exactly. Return each factKey exactly once.\n\nAudience: ${report.audience}\nReporting period: ${report.reportingPeriod}\nAs-of date: ${new Date(snapshot.asOf).toISOString()}\nFact pack:\n${JSON.stringify(factPack)}`;
  const startedAt = new Date();
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: geminiStructuredConfig({
      schema,
      maxOutputTokens: Number(
        process.env.GEMINI_REPORT_MAX_OUTPUT_TOKENS || 8192,
      ),
      thinkingLevel: "low",
    }),
  });
  const parsed = JSON.parse(response.text);
  const byKey = new Map();
  for (const claim of parsed.claims || []) {
    if (byKey.has(claim.factKey))
      throw new Error(`Duplicate generated claim for ${claim.factKey}`);
    byKey.set(claim.factKey, String(claim.text).trim().slice(0, 500));
  }
  if (byKey.size !== snapshot.facts.length)
    throw new Error("The report model did not return one claim per fact");
  const run = {
    _id: `agent-${createHash("sha256")
      .update(
        `${report._id}:${snapshot._id}:${REPORT_NARRATIVE_PROMPT_VERSION}`,
      )
      .digest("hex")
      .slice(0, 32)}`,
    idempotencyKey: `${report._id}:${snapshot._id}:${REPORT_NARRATIVE_PROMPT_VERSION}`,
    reportId: report._id,
    modelId: model,
    promptVersion: REPORT_NARRATIVE_PROMPT_VERSION,
    schemaVersion: "report-claims-v1",
    status: "COMPLETED",
    usage: response.usageMetadata || null,
    startedAt,
    completedAt: new Date(),
  };
  await db.collection("agentRuns").replaceOne({ _id: run._id }, run, {
    upsert: true,
  });
  return { byKey, run };
}
