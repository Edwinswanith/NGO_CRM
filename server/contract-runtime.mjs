const assetStores = new Set(["local", "blob", "r2"]);
const processors = new Set(["disabled", "fixture", "gemini"]);

export const CONTRACT_UAT_UPLOAD_LIMIT_BYTES = 4 * 1024 * 1024;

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

export function contractUatEnabled() {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.ENABLE_PRODUCTION_DEMO === "true" &&
    process.env.ENABLE_DEMO_PERSONAS === "true" &&
    process.env.ENABLE_ENTRA_AUTH !== "true" &&
    process.env.ENABLE_CONTRACT_UAT === "true"
  );
}

export function contractUatSynchronousProcessing() {
  return (
    contractUatEnabled() && process.env.CONTRACT_UAT_SYNC_PROCESSING === "true"
  );
}

export function contractUatUploadsPerHour() {
  const configured = Number.parseInt(
    process.env.CONTRACT_UAT_MAX_UPLOADS_PER_HOUR || "5",
    10,
  );
  if (!Number.isFinite(configured) || configured < 1) return 5;
  return Math.min(configured, 20);
}
