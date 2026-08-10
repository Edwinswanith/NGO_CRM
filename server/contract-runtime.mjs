const assetStores = new Set(["local", "blob", "r2"]);
const processors = new Set(["disabled", "fixture", "gemini"]);

export function contractAssetStore() {
  const configured = process.env.CONTRACT_ASSET_STORE;
  if (assetStores.has(configured)) return configured;
  if (process.env.CONTRACT_STORAGE === "local") return "local";
  return "blob";
}

export function contractProcessor() {
  const configured = process.env.CONTRACT_PROCESSOR;
  if (processors.has(configured)) return configured;
  if (process.env.CONTRACT_STORAGE === "local") return "fixture";
  return process.env.ENABLE_CONTRACT_AGENT === "true" ? "gemini" : "disabled";
}

export function contractIntelligenceEnabled() {
  return contractProcessor() !== "disabled";
}
