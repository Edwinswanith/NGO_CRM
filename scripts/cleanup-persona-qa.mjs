import { closeDatabase, connectDatabase } from "../server/db.mjs";
import { seedCollections } from "../server/seed-data.mjs";
import { seedDatabase } from "../server/seed.mjs";

const db = await connectDatabase();

try {
  const targets = {
    organisations: { name: "Persona QA Labs" },
    programmes: { name: "Persona QA Growth Programme" },
    projects: { name: "Persona QA project" },
    tasks: { title: "Persona QA follow-up" },
    memberships: { organisationId: "org-neuralbridge" },
    events: { name: "Persona QA Founder Clinic" },
    introductions: { purpose: "Responsible AI governance partnership" },
    outputs: { code: "QA01" },
    reports: { name: "Persona QA impact report" },
    taxonomies: { value: "Persona QA Sector" },
  };

  const removedIds = [];
  for (const [collectionName, filter] of Object.entries(targets)) {
    const records = await db
      .collection(collectionName)
      .find(filter, { projection: { _id: 1 } })
      .toArray();
    removedIds.push(...records.map((record) => record._id));
    await db.collection(collectionName).deleteMany(filter);
  }

  const seedIds = Object.values(seedCollections)
    .flat()
    .map((record) => record._id);
  await db.collection("auditEvents").deleteMany({
    resourceId: { $in: [...removedIds, ...seedIds] },
    seedTag: { $exists: false },
  });

  const counts = await seedDatabase(db);
  console.log(
    JSON.stringify(
      { cleaned: true, removedQaRecords: removedIds.length, counts },
      null,
      2,
    ),
  );
} finally {
  await closeDatabase();
}
