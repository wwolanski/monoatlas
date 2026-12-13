import fs from "node:fs";

import { describe, expect, it } from "vitest";

import { collectProjectionBaseline } from "../../../../../scripts/restructuring/projection-baseline.mjs";

const expected = JSON.parse(fs.readFileSync(new URL("../../fixtures/restructuring/projections.json", import.meta.url), "utf8")) as {
  seedEntryFields: string[];
  catalogFingerprint: string;
  seeds: Record<string, unknown>;
  plans: Record<string, { plan: { status: string }; originalIdVerified: boolean }>;
};

describe("public seed and change-plan projections", () => {
  it("preserves representative file bytes, metadata, provenance, fingerprints, and plans", () => {
    // Seed row metadataSha256 hashes every entry property except source content;
    // contentSha256 hashes exact UTF-8 bytes. Design, all references, and the
    // complete project and shared catalog fingerprint have separate hashes. Plan IDs are checked against the
    // original body before root normalization; normalized IDs and section hashes
    // then retain the whole plan while keeping reviewable operations and tasks.
    expect(expected.seedEntryFields).toEqual([
      "path", "kind", "nodeId", "owner", "role", "contentKind", "presence", "shortProvenanceOrNull",
      "contentFingerprintOrNull", "contentSha256OrNull", "metadataSha256",
    ]);
    expect(expected.catalogFingerprint).toBeTruthy();
    expect(Object.keys(expected.seeds)).toEqual([
      "lightweight-injected-operation", "ports-and-adapters-injected-operation",
      "react-starters-off", "react-starters-on", "react-state-example", "renamed-paths-and-feature-overrides",
      "zustand-state-examples", "tanstack-query-example", "xstate-workflow-example", "mixed-query-zustand-xstate",
    ]);
    expect(Object.keys(expected.plans)).toEqual(["enable-ports-and-adapters", "disable-ports-and-adapters", "add-feature", "organize-api", "configure-state", "configure-library"]);
    expect(Object.fromEntries(Object.entries(expected.plans).map(([name, { plan }]) => [name, plan.status]))).toEqual({
      "enable-ports-and-adapters": "requires-work", "disable-ports-and-adapters": "requires-work",
      "add-feature": "reviewable", "organize-api": "manual", "configure-state": "requires-work", "configure-library": "requires-work",
    });
    expect(Object.values(expected.plans).every(({ originalIdVerified }) => originalIdVerified)).toBe(true);
    expect(collectProjectionBaseline()).toEqual(expected);
  });
});
