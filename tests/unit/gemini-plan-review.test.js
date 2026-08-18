import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  runGeminiPlanReview,
  selectPlanReviewSourceUnits,
} from "../../server/gemini-specialist-agents.mjs";

function unit(id, assetId, sequence, text = id) {
  return { _id: id, assetId, sequence, text, textHash: `hash-${id}` };
}

describe("Gemini independent plan review context", () => {
  it("records advisory findings with valid citations without inventing blockers", async () => {
    const text = "The project must finish by 31 March 2026.";
    const sourceUnit = {
      _id: "source-project-end",
      assetId: "asset-contract",
      sequence: 1,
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
        project: {
          endDate: {
            value: "2026-03-31",
            sourceRefs: [
              {
                sourceUnitId: sourceUnit._id,
                assetId: sourceUnit.assetId,
                excerpt: sourceUnit.text,
              },
            ],
          },
        },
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
                message:
                  "The proposed close date is after the contract end date.",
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

  it("selects cited evidence and adjacent context without sending unrelated assets", () => {
    const units = [
      unit("a-1", "asset-a", 1),
      unit("a-2", "asset-a", 2),
      unit("a-3", "asset-a", 3),
      unit("a-4", "asset-a", 4),
      unit("b-1", "asset-b", 1),
    ];
    const canonicalSpec = {
      project: {
        name: {
          value: "Programme",
          sourceRefs: [{ sourceUnitId: "a-2", assetId: "asset-a" }],
        },
      },
    };

    expect(
      selectPlanReviewSourceUnits(canonicalSpec, units, {
        maxUnits: 3,
        neighborRadius: 1,
      }).map((item) => item._id),
    ).toEqual(["a-1", "a-2", "a-3"]);
  });

  it("always retains every cited unit even when the configured cap is lower", () => {
    const units = [
      unit("a-1", "asset-a", 1),
      unit("a-2", "asset-a", 2),
      unit("b-1", "asset-b", 1),
    ];
    const canonicalSpec = {
      sourceRefs: [
        { sourceUnitId: "a-1", assetId: "asset-a" },
        { sourceUnitId: "b-1", assetId: "asset-b" },
      ],
    };

    expect(
      selectPlanReviewSourceUnits(canonicalSpec, units, {
        maxUnits: 1,
        neighborRadius: 0,
      }).map((item) => item._id),
    ).toEqual(["a-1", "b-1"]);
  });
});
