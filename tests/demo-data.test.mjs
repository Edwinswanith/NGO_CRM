import assert from "node:assert/strict";
import test from "node:test";
import { closeDatabase, connectDatabase } from "../server/db.mjs";
import { inspectDemoData } from "../server/demo-data-contract.mjs";
import { seedCollections, seedTag } from "../server/seed-data.mjs";
import { seedDatabase } from "../server/seed.mjs";

test("the versioned fixture and live MongoDB baseline cover every demo-data field", async () => {
  const fixture = inspectDemoData(seedCollections);
  assert.deepEqual(fixture.errors, [], fixture.errors.join("\n"));

  const db = await connectDatabase();
  try {
    await seedDatabase(db);
    const liveCollections = Object.fromEntries(
      await Promise.all(
        Object.keys(seedCollections).map(async (name) => [
          name,
          await db.collection(name).find({ seedTag }).toArray(),
        ]),
      ),
    );
    const live = inspectDemoData(liveCollections);
    assert.deepEqual(live.errors, [], live.errors.join("\n"));
    assert.deepEqual(live.summary, fixture.summary);
    assert.equal(live.personas, 5);
    assert.ok(live.sectors >= 6);
  } finally {
    await closeDatabase();
  }
});
