import { connectDatabase } from "../server/db.mjs";
import { createApplication } from "../server/app.mjs";
import { seedDatabase } from "../server/seed.mjs";

const db = await connectDatabase();

if ((await db.collection("users").countDocuments()) === 0) {
  await seedDatabase(db);
}

export default createApplication(db);
