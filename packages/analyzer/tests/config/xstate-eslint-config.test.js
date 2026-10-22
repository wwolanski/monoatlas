import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyzeRepository } from "@repoatlas/analyzer";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";

const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-xstate-public-config-"));
afterAll(() => fs.rmSync(projectRoot, { recursive: true, force: true }));

async function diagnostics(enabled, rules = {}) {
  const root = path.join(projectRoot, enabled ? "active" : "inactive");
  const write = (relative, contents) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  write("package.json", JSON.stringify({ name: "workflow-fixture", dependencies: { xstate: "^5.33.3" } }));
  const source = 'import { createMachine } from "xstate"; export const workflow = createMachine({ states: { idle: {} } });';
  write("src/features/orders/application/state/workflows/broken.js", source);
  write("src/features/orders/application/state/workflows/excepted.js", source);
  write("src/features/plain/application/broken.js", source);
  write(".repoatlas/config.yaml", JSON.stringify(explicitFixtureConfig({
    paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null },
    tools: { eslint: { enabled: true }, typecheck: { enabled: false }, knip: { enabled: false } },
    architecture: { version: 2, features: { orders: { extensions: { "workflow-state": enabled }, decisions: enabled ? { "workflow-engine": "xstate" } : {} } } },
    rules,
  }, { featureNames: ["orders", "plain"] })));
  const result = await analyzeRepository({ root, command: "lint", eslintArgs: ["--eslint-only"] });
  expect(result.errors).toEqual([]);
  return result.diagnostics.filter(({ ruleId }) => ruleId.startsWith("XSTATE-"));
}

describe("XState public configuration", () => {
  it("maps diagnostics to public IDs and honors severity and file exceptions", async () => {
    const result = await diagnostics(true, { "XSTATE-001": { severity: "warning", exceptions: ["src/features/orders/application/state/workflows/excepted.js"] } });
    expect(result).toEqual([expect.objectContaining({
      ruleId: "XSTATE-001", severity: "warning",
      location: expect.objectContaining({ file: "src/features/orders/application/state/workflows/broken.js" }),
    })]);
  });

  it("keeps inactive integration scopes free of XState diagnostics", async () => {
    expect(await diagnostics(false)).toEqual([]);
  });
});
