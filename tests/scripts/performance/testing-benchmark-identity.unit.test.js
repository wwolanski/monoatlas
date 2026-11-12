/**
 * @scenario-id testing-benchmark-toolchain-identity
 * @targets repository
 * @scenario Performance baselines compare implementation changes under the same external toolchain.
 * @flow Install changed RepoAtlas archives → identify external dependencies → compare compatible benchmark identities.
 * @expect RepoAtlas archive changes allow comparison while external dependency changes require a new baseline.
 */
import { describe, expect, it } from "vitest";
import { testingBaselineIdentity, testingBenchmarkRegressions, testingDependencyIdentity } from "../../../scripts/performance/testing-benchmark-identity.mjs";

const lockfile = (ownIntegrity, externalIntegrity = "typescript-original") => ({ packages: {
  "": { dependencies: { "@repoatlas/analyzer": "file:../analyzer.tgz" } },
  "node_modules/@repoatlas/analyzer": { version: "2.0.0", integrity: ownIntegrity },
  "node_modules/@repoatlas/cli": { version: "2.0.0", integrity: ownIntegrity },
  "node_modules/typescript": { version: "5.9.3", integrity: externalIntegrity },
} });

describe("testing benchmark compatibility", () => {
  it("permits comparing changed RepoAtlas archives with identical external tools", () => {
    expect(testingDependencyIdentity(lockfile("old-implementation")))
      .toBe(testingDependencyIdentity(lockfile("new-implementation")));
    expect(testingBaselineIdentity({ node: "24", corpus: "fixed", externalDependencies: "tools", consumerLockfile: "old" }))
      .toEqual(testingBaselineIdentity({ node: "24", corpus: "fixed", externalDependencies: "tools", consumerLockfile: "new" }));
  });

  it("retains dependency content and environment changes in the comparable identity", () => {
    expect(testingDependencyIdentity(lockfile("own", "old-tool-content")))
      .not.toBe(testingDependencyIdentity(lockfile("own", "new-tool-content")));
    expect(testingBaselineIdentity({ node: "24", externalDependencies: "old-tools" }))
      .not.toEqual(testingBaselineIdentity({ node: "24", externalDependencies: "new-tools" }));
    expect(testingBaselineIdentity({ node: "24", corpus: "first" }))
      .not.toEqual(testingBaselineIdentity({ node: "24", corpus: "second" }));
  });

  it("allows the 20 percent boundary and rejects a larger median regression", () => {
    expect(testingBenchmarkRegressions({ inspect: { medianMs: 120 } }, { inspect: { medianMs: 100 } })).toEqual([]);
    expect(testingBenchmarkRegressions({ inspect: { medianMs: 121 } }, { inspect: { medianMs: 100 } }))
      .toEqual([{ operation: "inspect", previousMs: 100, currentMs: 121 }]);
  });

  it("rejects missing or corrupt baseline medians instead of silently passing", () => {
    for (const medianMs of [undefined, null, "100", NaN, 0, -1]) {
      expect(() => testingBenchmarkRegressions({ inspect: { medianMs: 100 } }, { inspect: { medianMs } })).toThrow(TypeError);
    }
  });
});
