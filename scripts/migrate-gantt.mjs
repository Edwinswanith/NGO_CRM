import { createHash } from "node:crypto";
import { connectDatabase, closeDatabase } from "../server/db.mjs";
import { pathToFileURL } from "node:url";

function stableId(prefix, value) {
  return `${prefix}-${createHash("sha256").update(value).digest("hex").slice(0, 20)}`;
}

export async function migrateGantt(db) {
  const projects = await db
    .collection("projects")
    .find({ "planItems.0": { $exists: true } })
    .toArray();
  let planItems = 0;
  let baselines = 0;
  for (const project of projects) {
    const operations = (project.planItems || []).map((item, index) => {
      const itemId =
        item.id ||
        stableId("plan-legacy", `${project._id}:${index}:${item.name}`);
      return {
        updateOne: {
          filter: { _id: itemId },
          update: {
            $setOnInsert: {
              ...item,
              _id: itemId,
              id: itemId,
              projectId: project._id,
              startDate: item.startDate ? new Date(item.startDate) : null,
              endDate: item.endDate ? new Date(item.endDate) : null,
              dateBasis: item.dateBasis || "USER_SET",
              sourceRefs: item.sourceRefs || [],
              reportable: item.reportable !== false,
              weight: Number(item.weight) || 1,
              version: Number(item.version) || 1,
              migratedFromEmbeddedPlan: true,
              createdAt: item.createdAt || project.createdAt || new Date(),
            },
          },
          upsert: true,
        },
      };
    });
    if (operations.length) {
      const result = await db
        .collection("projectPlanItems")
        .bulkWrite(operations);
      planItems += result.upsertedCount;
    }
    if (project.planBaseline?.items?.length) {
      const baselineId = stableId("baseline-legacy", project._id);
      const result = await db.collection("projectPlanBaselines").updateOne(
        { _id: baselineId },
        {
          $setOnInsert: {
            _id: baselineId,
            projectId: project._id,
            version: Number(project.planBaseline.version) || 1,
            note: "Migrated legacy project baseline",
            items: project.planBaseline.items,
            immutable: true,
            migratedFromEmbeddedPlan: true,
            createdAt: project.planBaseline.createdAt || new Date(),
            createdBy: project.planBaseline.createdBy || "migration",
          },
        },
        { upsert: true },
      );
      baselines += result.upsertedCount;
    }
    await db.collection("projects").updateOne(
      { _id: project._id },
      {
        $set: {
          planCollectionMigrationVersion: 1,
          planCollectionMigratedAt: new Date(),
        },
      },
    );
  }
  return { projects: projects.length, planItems, baselines };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const db = await connectDatabase();
  try {
    console.log(JSON.stringify(await migrateGantt(db), null, 2));
  } finally {
    await closeDatabase();
  }
}
