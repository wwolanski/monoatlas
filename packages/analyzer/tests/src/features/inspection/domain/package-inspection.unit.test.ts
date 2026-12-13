import { describe, expect, it } from "vitest";

import { packageFeatureRuleIds } from "#src/features/architecture/index.js";
import { inspectPackageContext } from "#src/features/inspection/domain/package-inspection.js";

const inspect = (layout: "flat" | "layered" | "feature-layered", enabled = true) => inspectPackageContext({
  name: "@example/catalog",
  path: "packages/catalog",
  role: "domain",
  feature: "products",
  boundary: "packages/catalog/src/products/domain",
  enabled,
  layout,
  enforcePublicImports: true,
  allowedDependencies: null,
});

describe("package feature inspection", () => {
  it("includes feature-layered boundary rules on enabled package nodes", () => {
    expect(inspect("feature-layered").node.rules).toEqual(expect.arrayContaining([...packageFeatureRuleIds]));
  });

  it("does not apply feature boundary rules to other layouts or disabled packages", () => {
    for (const context of [inspect("flat"), inspect("layered"), inspect("feature-layered", false)]) {
      expect(context.node.rules).not.toEqual(expect.arrayContaining([...packageFeatureRuleIds]));
    }
  });
});
