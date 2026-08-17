import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runGeminiPlanReview } from "../../server/gemini-specialist-agents.mjs";

describe("independent Gemini plan review", () => {
  it("records advisory findings with valid citations without inventing blockers", async () => {
    const text = "The project must finish by 31 March 2026.";
    const sourceUnit = {
      _id: "source-project-end",
      assetId: "asset-contract",
      text,
      textHash: createHash("sha256").update(text).digest("hex"),
      charCount: text.length,
    };
    const result = await runGeminiPlanReview({
      importId: "import-review",
      modelId: "mock-gemini-review",
      sourceUnits: [sourceUnit],
      canonicalSpec: {
        importId: "import-review",
        project: { endDate: { value: "2026-03-31" } },
        deliveryPlan: [
          {
            id: "plan-close",
            name: "Project close",
            endDate: "2026-04-30",
          },
        ],
      },
      invoke: async ({ specialist }) => {
        expect(specialist).toBe("independent_plan_review");
        return {
          data: {
            verdict: "NEEDS_HUMAN_REVIEW",
            summary: "One plan date needs confirmation.",
            findings: [
              {
                code: "PLAN_END_AFTER_CONTRACT",
                category: "SCHEDULE_RISK",
                path: "deliveryPlan.plan-close.endDate",
                message: "The proposed close date is after the contract end date.",
                sourceRefs: [
                  {
                    sourceUnitId: sourceUnit._id,
                    assetId: sourceUnit.assetId,
                    excerpt: sourceUnit.text,
                  },
                  {
                    sourceUnitId: "made-up-source",
                    assetId: sourceUnit.assetId,
                    excerpt: "Unsupported text",
                  },
                ],
              },
            ],
          },
          usage: { inputTokens: 20, outputTokens: 10 },
        };
      },
    });

    expect(result.review).toMatchObject({
      verdict: "NEEDS_HUMAN_REVIEW",
      summary: "One plan date needs confirmation.",
    });
    expect(result.review.findings[0].sourceRefs).toHaveLength(1);
    expect(result.review.findings[0].sourceRefs[0].sourceUnitId).toBe(
      sourceUnit._id,
    );
    expect(result.receipt).toMatchObject({
      specialist: "independent-plan-review",
      modelId: "mock-gemini-review",
    });
  });
});
