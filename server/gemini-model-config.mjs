export const DEFAULT_GEMINI_MODEL = "gemini-3.6-flash";

const allowedThinkingLevels = new Set(["minimal", "low", "medium", "high"]);

function configuredValue(value) {
  const normalized = String(value || "").trim();
  return normalized || null;
}

export function geminiModelFor(purpose = "extract") {
  const extractModel =
    configuredValue(process.env.GEMINI_EXTRACT_MODEL) || DEFAULT_GEMINI_MODEL;
  if (purpose === "planning")
    return configuredValue(process.env.GEMINI_PLANNING_MODEL) || extractModel;
  if (purpose === "review")
    return configuredValue(process.env.GEMINI_REVIEW_MODEL) || extractModel;
  return extractModel;
}

export function geminiThinkingLevel(fallback = "low") {
  const configured = String(process.env.GEMINI_THINKING_LEVEL || "")
    .trim()
    .toLowerCase();
  return allowedThinkingLevels.has(configured) ? configured : fallback;
}

export function geminiStructuredConfig({
  schema,
  maxOutputTokens,
  thinkingLevel = geminiThinkingLevel(),
}) {
  const normalizedThinkingLevel = geminiThinkingLevel(
    allowedThinkingLevels.has(thinkingLevel) ? thinkingLevel : "low",
  );
  return {
    thinkingConfig: { thinkingLevel: normalizedThinkingLevel },
    maxOutputTokens,
    responseMimeType: "application/json",
    responseJsonSchema: schema,
  };
}
