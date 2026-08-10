export async function publishOutboxEvent(db, eventId) {
  const event = await db
    .collection("outboxEvents")
    .findOne({ _id: eventId, status: "PENDING" });
  if (!event) return null;
  try {
    if (["contract.materialized", "event.completed"].includes(event.type)) {
      await db.collection("workbookDefinitions").updateOne(
        { projectId: event.payload?.projectId || event.projectId },
        {
          $set: {
            projectionStatus: "DIRTY",
            projectionInvalidatedAt: new Date(),
            projectionInvalidatedByEvent: event._id,
          },
        },
      );
    }
    return db.collection("outboxEvents").findOneAndUpdate(
      { _id: event._id, status: "PENDING" },
      {
        $set: { status: "PUBLISHED", publishedAt: new Date() },
        $inc: { attempts: 1 },
      },
      { returnDocument: "after" },
    );
  } catch (error) {
    await db.collection("outboxEvents").updateOne(
      { _id: event._id },
      {
        $set: {
          lastError: String(error.message || error).slice(0, 1000),
          lastAttemptAt: new Date(),
        },
        $inc: { attempts: 1 },
      },
    );
    return null;
  }
}
