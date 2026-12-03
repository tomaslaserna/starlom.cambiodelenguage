import test from "node:test";
import assert from "node:assert/strict";

import nextConfig from "../next.config.ts";

test("the ERP permits same-origin microphone capture without enabling the camera", async () => {
  const rules = await nextConfig.headers();
  const globalRule = rules.find((rule) => rule.source === "/:path*");
  const policy = globalRule?.headers.find((header) => header.key === "Permissions-Policy")?.value;

  assert.equal(
    policy,
    "camera=(), microphone=(self), geolocation=(self), payment=(), usb=()",
  );
});
