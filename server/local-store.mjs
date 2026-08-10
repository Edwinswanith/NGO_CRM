import path from "node:path";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { contractAssetStore } from "./contract-runtime.mjs";

const defaultRoot = path.join(process.cwd(), ".local-store");

export function localStoreEnabled() {
  return contractAssetStore() === "local";
}

export function isLocalAsset(asset) {
  return asset?.storageProvider === "local";
}

function localRoot() {
  return path.resolve(process.env.LOCAL_STORE_DIR || defaultRoot);
}

function safeAssetId(asset) {
  const value = String(asset?._id || "");
  if (!/^asset-[a-zA-Z0-9-]+$/.test(value))
    throw new Error("Invalid local asset identifier");
  return value;
}

function extensionFor(asset) {
  const extension = path.extname(String(asset?.name || "")).toLowerCase();
  return /^[.][a-z0-9]{1,8}$/.test(extension) ? extension : "";
}

export function localAssetPath(asset) {
  return path.join(
    localRoot(),
    "assets",
    `${safeAssetId(asset)}${extensionFor(asset)}`,
  );
}

export async function saveLocalAsset(asset, buffer) {
  const destination = localAssetPath(asset);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, buffer, { flag: "wx" });
  return destination;
}

export async function readLocalAsset(asset, limit = 51 * 1024 * 1024) {
  const source = localAssetPath(asset);
  const metadata = await stat(source);
  if (metadata.size > limit)
    throw new Error("Local asset exceeds the extraction size limit");
  return readFile(source);
}

export async function removeLocalAsset(asset) {
  await rm(localAssetPath(asset), { force: true });
}
