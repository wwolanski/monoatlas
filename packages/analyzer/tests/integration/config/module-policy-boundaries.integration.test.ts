/*
 * @scenario-id monoatlas-analyzer-config-module-policy-boundaries
 * @targets package:analyzer
 * @scenario blocks UI and application imports into server cache while allowing composition imports
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: blocks UI and application imports into server cache while allowing composition imports
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFixtureConfig } from "../../support/create-config.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const source = "client/src";
const layers = { domain: "domain", application: "application", infrastructure: "infrastructure", ui: "ui", composition: "composition" };
const files = [
  "app/main.js",
  "features/orders/ui/view.js",
  "features/orders/application/handler.js",
  "features/orders/composition/wiring.js",
  "features/orders/infrastructure/api/cache/invalidation.js",
];
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-module-policy-boundaries-"));
  for (const file of files) {
    const filename = path.join(root, source, file);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, "export const value = 1;\n");
  }
  fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { allowJs: true, baseUrl: ".", paths: { "@/*": [`${source}/*`] } }, include: [`${source}/**/*`] }));
});

async function lint(from: string, target: string, statement = "import") {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createFixtureConfig({ config: {
    root,
    architecture: {
      profile: "feature-layered", version: 2, layers,
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "http-client": "feature", "cache-invalidation": "events" },
    },
    paths: { source, features: `${source}/features`, packages: null, tests: null, tsconfig: "tsconfig.json" },
    typescript: { manifest: [] }, rules: {},
  } }) });
  const [result] = await eslint.lintText(`${statement} '${`@/${target}`}';\n`, { filePath: path.join(root, source, from) });
  expect(result.messages.filter(({ fatal }) => fatal)).toEqual([]);
  return result.messages.filter(({ message }) => /^(BOUNDARY|API|PLACEMENT|PURITY|STATE)-\d+:/.test(message));
}

describe("module policy bindings preserve import boundaries", () => {
  it("blocks UI and application imports into server cache while allowing composition imports", async () => {
    const cache = "features/orders/infrastructure/api/cache/invalidation.js";
    expect(await lint("features/orders/ui/view.js", cache)).toContainEqual(expect.objectContaining({ message: expect.stringContaining("BOUNDARY-006:") }));
    expect(await lint("features/orders/application/handler.js", cache)).toContainEqual(expect.objectContaining({ message: expect.stringContaining("BOUNDARY-004:") }));
    expect(await lint("features/orders/composition/wiring.js", cache)).toEqual([]);
  });
});
