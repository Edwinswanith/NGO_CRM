import { connectDatabase, closeDatabase } from "./db.mjs";
import { seedCollections, seedTag } from "./seed-data.mjs";
import { pathToFileURL } from "node:url";

export async function seedDatabase(db) {
  for (const [name, documents] of Object.entries(seedCollections)) {
    const collection = db.collection(name);
    await collection.deleteMany({ seedTag });
    if (documents.length)
      await collection.insertMany(documents, { ordered: true });
  }

  await Promise.all([
    db.collection("users").createIndex({ email: 1 }, { unique: true }),
    db.collection("organisations").createIndex({ name: 1 }),
    db
      .collection("organisations")
      .createIndex({ companyNumber: 1 }, { unique: true, sparse: true }),
    db.collection("projects").createIndex({ managerId: 1, health: 1 }),
    db.collection("tasks").createIndex({ ownerId: 1, status: 1, dueDate: 1 }),
    db
      .collection("memberships")
      .createIndex({ organisationId: 1 }, { unique: true }),
    db.collection("evidence").createIndex({ outputId: 1, status: 1 }),
    db.collection("reports").createIndex({ ownerId: 1, status: 1 }),
    db
      .collection("taxonomies")
      .createIndex({ category: 1, value: 1 }, { unique: true }),
    db.collection("auditEvents").createIndex({ createdAt: -1 }),
  ]);

  return Object.fromEntries(
    Object.entries(seedCollections).map(([name, documents]) => [
      name,
      documents.length,
    ]),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const db = await connectDatabase();
  try {
    const counts = await seedDatabase(db);
    console.log(
      JSON.stringify(
        { seeded: true, database: db.databaseName, counts },
        null,
        2,
      ),
    );
  } finally {
    await closeDatabase();
  }
}
