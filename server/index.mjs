import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { connectDatabase, closeDatabase } from "./db.mjs";
import { createApplication } from "./app.mjs";
import { seedDatabase } from "./seed.mjs";
import { validateProductionEnvironment } from "./environment.mjs";
import { ensureOutreachIndexes } from "./outreach-indexes.mjs";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dirname, "..");
const args = process.argv.slice(2);
const valueAfter = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const port = Number(valueAfter("--port", process.env.PORT || 4173));
const host = valueAfter("--host", "0.0.0.0");
const production = process.env.NODE_ENV === "production";

validateProductionEnvironment();

const db = await connectDatabase();
await ensureOutreachIndexes(db);
if (!production && (await db.collection("users").countDocuments()) === 0)
  await seedDatabase(db);
if (production && (await db.collection("users").countDocuments()) === 0)
  throw new Error(
    "The production database is not provisioned; run an approved migration before launch",
  );

const app = createApplication(db);

if (production) {
  const clientRoot = path.join(root, "dist/client");
  app.use(express.static(clientRoot));
  app.get("*", (_req, res) =>
    res.sendFile(path.join(clientRoot, "index.html")),
  );
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({
    root,
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
}

const server = app.listen(port, host, () => {
  console.log(`Connected Growth Lab running on http://${host}:${port}`);
  console.log(`MongoDB connected: ${db.databaseName}`);
});

const shutdown = async () => {
  server.close();
  await closeDatabase();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
