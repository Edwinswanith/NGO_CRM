import { contractAssetStore, contractProcessor } from "./contract-runtime.mjs";

function requireVariables(names) {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) {
    throw new Error(
      `Production configuration is missing: ${missing.join(", ")}`,
    );
  }
}

export function validateProductionEnvironment() {
  if (process.env.NODE_ENV !== "production") return;
  const assetStore = contractAssetStore();
  const processor = contractProcessor();
  if (assetStore === "local")
    throw new Error("Local contract storage cannot be enabled in production");
  if (processor === "fixture")
    throw new Error("The fixture contract processor cannot run in production");
  requireVariables(["MONGODB_URI"]);
  if (assetStore === "r2")
    requireVariables([
      "R2_ENDPOINT",
      "R2_BUCKET",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
    ]);
  const productionDemo = process.env.ENABLE_PRODUCTION_DEMO === "true";
  if (productionDemo) {
    if (process.env.ENABLE_ENTRA_AUTH === "true")
      throw new Error(
        "Production demo mode and Microsoft Entra authentication are mutually exclusive",
      );
    if (process.env.ENABLE_DEMO_PERSONAS !== "true")
      throw new Error("Production demo mode requires the demo personas switch");
    if (processor !== "disabled")
      throw new Error(
        "Contract intelligence must remain disabled in production demo mode",
      );
  } else {
    if (process.env.ENABLE_ENTRA_AUTH !== "true")
      throw new Error(
        "Microsoft Entra authentication must be enabled in production",
      );
    if (process.env.ENABLE_DEMO_PERSONAS === "true")
      throw new Error("Development personas must be disabled in production");
    requireVariables([
      "ENTRA_TENANT_ID",
      "ENTRA_API_AUDIENCE",
      "VITE_ENTRA_CLIENT_ID",
      "VITE_ENTRA_TENANT_ID",
      "VITE_ENTRA_API_SCOPE",
    ]);
  }
  if (processor !== "disabled") {
    if (assetStore === "blob") requireVariables(["BLOB_READ_WRITE_TOKEN"]);
    requireVariables(["MALWARE_SCANNER_URL"]);
    if (processor === "gemini") requireVariables(["GEMINI_API_KEY"]);
    if (process.env.ALLOW_BASIC_FILE_VALIDATION === "true")
      throw new Error(
        "Basic file validation cannot replace malware scanning in production",
      );
    if (process.env.ENABLE_AGENT_FIXTURES === "true")
      throw new Error(
        "Deterministic agent fixtures must be disabled in production",
      );
    if (
      processor === "gemini" &&
      process.env.ENABLE_DURABLE_WORKFLOW !== "true"
    )
      throw new Error(
        "Durable contract workflow must be enabled in production",
      );
  }
}
