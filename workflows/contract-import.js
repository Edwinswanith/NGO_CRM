import { connectDatabase } from "../server/db.mjs";
import { runContractAgentPipeline } from "../server/contract-agent-pipeline.mjs";

async function extractContractPackage(input) {
  "use step";
  const db = await connectDatabase();
  const existing = await db
    .collection("contractImports")
    .findOne({ _id: input.importId });
  if (!existing) throw new Error("Contract import no longer exists");
  if (
    ["PM_REVIEW", "IMPACT_REVIEW", "APPROVED", "ACTIVE"].includes(
      existing.state,
    )
  )
    return { state: existing.state, proposalVersion: existing.version };
  await runContractAgentPipeline(db, input.importId, { processor: "gemini" });
  return { state: "PM_REVIEW", proposalVersion: existing.version };
}
extractContractPackage.maxRetries = 9;

async function recordDeadLetter(input, message) {
  "use step";
  const db = await connectDatabase();
  const now = new Date();
  await Promise.all([
    db.collection("deadLetterJobs").updateOne(
      { idempotencyKey: `${input.importId}:extract:${input.schemaVersion}` },
      {
        $set: {
          importId: input.importId,
          stage: "EXTRACTING",
          schemaVersion: input.schemaVersion,
          finalError: String(message).slice(0, 2000),
          attempts: 10,
          status: "OPEN",
          updatedAt: now,
        },
        $setOnInsert: {
          _id: `dead-${input.importId}-${input.schemaVersion}`,
          createdAt: now,
        },
      },
      { upsert: true },
    ),
    db.collection("contractImports").updateOne(
      { _id: input.importId },
      {
        $set: {
          state: "TERMINAL_FAILED",
          lastError: String(message).slice(0, 2000),
          updatedAt: now,
        },
      },
    ),
  ]);
}

export async function contractImportWorkflow(input) {
  "use workflow";
  try {
    return await extractContractPackage(input);
  } catch (error) {
    await recordDeadLetter(
      input,
      error instanceof Error ? error.message : String(error),
    );
    return { state: "TERMINAL_FAILED" };
  }
}
