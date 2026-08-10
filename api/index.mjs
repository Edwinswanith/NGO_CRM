import { connectDatabase } from "../server/db.mjs";
import { createApplication } from "../server/app.mjs";
import { seedDatabase } from "../server/seed.mjs";
import { validateProductionEnvironment } from "../server/environment.mjs";
import { ensureOutreachIndexes } from "../server/outreach-indexes.mjs";

validateProductionEnvironment();

const db = await connectDatabase();
await ensureOutreachIndexes(db);

if (
  process.env.NODE_ENV !== "production" &&
  (await db.collection("users").countDocuments()) === 0
) {
  await seedDatabase(db);
}
if (
  process.env.NODE_ENV === "production" &&
  (await db.collection("users").countDocuments()) === 0
) {
  throw new Error(
    "The production database is not provisioned; run an approved migration before launch",
  );
}

export default createApplication(db);
