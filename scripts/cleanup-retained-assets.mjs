import { del } from "@vercel/blob";
import { connectDatabase, closeDatabase } from "../server/db.mjs";
import { pathToFileURL } from "node:url";

function beforeDays(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export async function findRetentionCandidates(db) {
  const cancelledImports = await db
    .collection("contractImports")
    .find({
      state: "CANCELLED",
      cancelledAt: { $lt: beforeDays(30) },
      retentionProcessedAt: { $exists: false },
    })
    .toArray();
  const rejectedAssetIds = cancelledImports.flatMap(
    (record) => record.assetIds || [],
  );
  const rejectedAssets = rejectedAssetIds.length
    ? await db
        .collection("assets")
        .find({ _id: { $in: rejectedAssetIds }, archived: { $ne: true } })
        .toArray()
    : [];
  const draftExports = await db
    .collection("assets")
    .find({
      purpose: { $in: ["WORKBOOK_EXPORT", "REPORT_EXPORT"] },
      createdAt: { $lt: beforeDays(90) },
      evidenceStatus: "GENERATED",
      archived: { $ne: true },
    })
    .toArray();
  return {
    cancelledImports,
    assets: [...rejectedAssets, ...draftExports].filter(
      (asset, index, values) =>
        values.findIndex((candidate) => candidate._id === asset._id) === index,
    ),
  };
}

export async function applyRetentionCleanup(db, candidates) {
  for (const asset of candidates.assets) {
    await del(asset.pathname, { token: process.env.BLOB_READ_WRITE_TOKEN });
    await db.collection("assets").updateOne(
      { _id: asset._id, archived: { $ne: true } },
      {
        $set: {
          archived: true,
          archivedAt: new Date(),
          archivedBy: "retention-policy",
          retentionStatus: "DELETED_FROM_BLOB",
        },
      },
    );
  }
  if (candidates.cancelledImports.length) {
    await db
      .collection("contractImports")
      .updateMany(
        { _id: { $in: candidates.cancelledImports.map((item) => item._id) } },
        { $set: { retentionProcessedAt: new Date() } },
      );
  }
  return { deletedAssets: candidates.assets.length };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const db = await connectDatabase();
  try {
    const candidates = await findRetentionCandidates(db);
    if (!process.argv.includes("--apply")) {
      console.log(
        JSON.stringify(
          {
            dryRun: true,
            cancelledImports: candidates.cancelledImports.map(
              (item) => item._id,
            ),
            assets: candidates.assets.map((item) => ({
              id: item._id,
              pathname: item.pathname,
              purpose: item.purpose,
            })),
          },
          null,
          2,
        ),
      );
    } else {
      if (!process.env.BLOB_READ_WRITE_TOKEN)
        throw new Error(
          "BLOB_READ_WRITE_TOKEN is required to apply retention cleanup",
        );
      console.log(
        JSON.stringify(await applyRetentionCleanup(db, candidates), null, 2),
      );
    }
  } finally {
    await closeDatabase();
  }
}
