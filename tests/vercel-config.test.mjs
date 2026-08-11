import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { test } from "node:test";

test("Vercel configuration preserves API routing and SPA navigation", async () => {
  const config = JSON.parse(await readFile("vercel.json", "utf8"));
  assert.equal(config.framework, "vite");
  assert.equal(config.outputDirectory, "dist/client");
  assert.equal(config.functions["api/index.mjs"].maxDuration, 300);
  assert.deepEqual(config.rewrites[0], {
    source: "/api/:path*",
    destination: "/api",
  });
  assert.deepEqual(config.rewrites.at(-1), {
    source: "/(.*)",
    destination: "/index.html",
  });
  await access("api/index.mjs");
});
