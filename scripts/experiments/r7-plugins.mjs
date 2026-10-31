import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const pinned = {
  eslint: "9.39.5",
  "eslint-plugin-n": "18.5.0",
  "eslint-plugin-import-x": "4.17.1",
  "eslint-plugin-jsx-a11y": "6.10.2",
  "eslint-plugin-react": "7.37.5",
  "eslint-plugin-playwright": "2.12.1",
  "@vitest/eslint-plugin": "1.6.27",
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-r7-plugin-pilot-"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const output = path.resolve("docs/archive/vision/implementation/r7-plugins-candidates.json");

function run(executable, args, cwd, timeout = 180_000) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0,
    `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(file, source) {
  const filename = path.join(scratch, file);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return filename;
}

async function importPackage(require, packageName) {
  return import(pathToFileURL(require.resolve(packageName)).href);
}

function installedVersion(require, packageName) {
  let directory = path.dirname(require.resolve(packageName));
  while (directory !== path.dirname(directory)) {
    const manifest = path.join(directory, "package.json");
    if (fs.existsSync(manifest)) {
      const data = JSON.parse(fs.readFileSync(manifest, "utf8"));
      if (data.name === packageName) return data.version;
    }
    directory = path.dirname(directory);
  }
  throw new Error(`Could not find installed package manifest for ${packageName}`);
}

async function lint(ESLint, files, configs) {
  const eslint = new ESLint({ cwd: scratch, overrideConfigFile: true, overrideConfig: configs });
  const results = [];
  for (const file of files) {
    const [result] = await eslint.lintFiles([file]);
    results.push({
      file: path.relative(scratch, file).split(path.sep).join("/"),
      ruleIds: result.messages.map(({ ruleId }) => ruleId).filter(Boolean).sort(),
      messages: result.messages.map(({ ruleId, message, severity }) => ({ ruleId, message, severity })),
      fatalErrorCount: result.fatalErrorCount,
    });
  }
  assert.ok(results.every(({ fatalErrorCount }) => fatalErrorCount === 0), JSON.stringify(results, null, 2));
  return results;
}

try {
  fs.writeFileSync(path.join(scratch, "package.json"), JSON.stringify({
    name: "repoatlas-r7-plugin-pilot",
    private: true,
    type: "module",
    engines: { node: ">=20.19" },
  }, null, 2));
  run(npm, ["install", "--no-save", "--no-package-lock", "--ignore-scripts", ...Object.entries(pinned)
    .map(([name, version]) => `${name}@${version}`)], scratch);

  const require = createRequire(path.join(scratch, "package.json"));
  const eslintModule = await importPackage(require, "eslint");
  const ESLint = eslintModule.ESLint;
  const nodePlugin = (await importPackage(require, "eslint-plugin-n")).default;
  const importX = (await importPackage(require, "eslint-plugin-import-x")).importX;
  const jsxA11y = (await importPackage(require, "eslint-plugin-jsx-a11y")).default;
  const react = (await importPackage(require, "eslint-plugin-react")).default;
  const playwright = (await importPackage(require, "eslint-plugin-playwright")).default;
  const vitest = (await importPackage(require, "@vitest/eslint-plugin")).default;

  const nodeSupported = write("node/supported.js", 'import { parseArgs } from "node:util"; export { parseArgs };\n');
  const nodeUnsupported = write("node/unsupported.js", 'import { DatabaseSync } from "node:sqlite"; export { DatabaseSync };\n');
  const nodeMissing = write("node/missing.js", 'import missing from "./missing-module.js"; export { missing };\n');
  const nodeLint = await lint(ESLint, [nodeSupported, nodeUnsupported, nodeMissing], [{
    files: ["node/**/*.js"],
    plugins: { n: nodePlugin, "import-x": importX },
    settings: { node: { version: ">=20.19" } },
    rules: {
      "n/no-unsupported-features/node-builtins": "error",
      "n/no-missing-import": "error",
      "import-x/no-unresolved": "error",
    },
  }]);
  assert.deepEqual(nodeLint[0].ruleIds, []);
  assert.ok(nodeLint[1].ruleIds.includes("n/no-unsupported-features/node-builtins"), JSON.stringify(nodeLint[1]));
  assert.ok(nodeLint[2].ruleIds.includes("n/no-missing-import"), JSON.stringify(nodeLint[2]));
  assert.ok(nodeLint[2].ruleIds.includes("import-x/no-unresolved"), JSON.stringify(nodeLint[2]));

  const a11yBad = write("client/bad.jsx", 'export function View() { return <img src="logo.png" />; }\n');
  const a11yGood = write("client/good.jsx", 'export function View() { return <img src="logo.png" alt="Company logo" />; }\n');
  const a11yLint = await lint(ESLint, [a11yBad, a11yGood], [{
    files: ["client/**/*.jsx"],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { "jsx-a11y": jsxA11y, react },
    rules: {
      "jsx-a11y/alt-text": "error",
      "react/jsx-no-undef": "error",
    },
  }]);
  assert.ok(a11yLint[0].ruleIds.includes("jsx-a11y/alt-text"), JSON.stringify(a11yLint[0]));
  assert.deepEqual(a11yLint[1].ruleIds, []);

  const e2eConditional = write("tests/e2e/checkout.spec.js", 'import { test, expect } from "@playwright/test"; test("checkout", async () => { if (true) expect(true).toBe(true); });\n');
  const e2eNormal = write("tests/e2e/search.spec.js", 'import { test, expect } from "@playwright/test"; test("search", async () => { expect(true).toBe(true); });\n');
  const unitConditional = write("tests/unit/checkout.test.js", 'import { test, expect } from "vitest"; test("checkout", () => { if (true) expect(true).toBe(true); });\n');
  const unitNormal = write("tests/unit/search.test.js", 'import { test, expect } from "vitest"; test("search", () => { expect(true).toBe(true); });\n');
  assert.ok(playwright.rules["no-conditional-expect"], "Pinned Playwright plugin must expose no-conditional-expect.");
  assert.ok(vitest.rules["no-conditional-expect"], "Pinned Vitest plugin must expose no-conditional-expect.");
  const testLint = await lint(ESLint, [e2eConditional, e2eNormal, unitConditional, unitNormal], [
    {
      files: ["tests/e2e/**/*.spec.js"],
      plugins: { playwright },
      rules: { "playwright/no-conditional-expect": "error" },
    },
    {
      files: ["tests/**/*.test.js"],
      ignores: ["tests/e2e/**"],
      plugins: { vitest },
      rules: { "vitest/no-conditional-expect": "error" },
    },
  ]);
  assert.ok(testLint[0].ruleIds.includes("playwright/no-conditional-expect"), JSON.stringify(testLint[0]));
  assert.deepEqual(testLint[1].ruleIds, []);
  assert.ok(testLint[2].ruleIds.includes("vitest/no-conditional-expect"), JSON.stringify(testLint[2]));
  assert.deepEqual(testLint[3].ruleIds, []);

  const evidence = {
    auditDate: new Date().toISOString().slice(0, 10),
    status: "isolated-pilots-complete; all candidates no-go for default/public activation",
    decisions: {
      "eslint-plugin-n": { decision: "no-go-default-1.0", pilot: "positive/negative built-in API case passed; missing-import overlap with ImportX confirmed" },
      "eslint-plugin-promise": { decision: "no-go-default-1.0", pilot: "not run; no unmet atomic obligation identified" },
      "eslint-plugin-jsx-a11y": { decision: "no-go-default-1.0", pilot: "missing-alt positive/negative passed; static JSX is not runtime accessibility evidence" },
      "eslint-plugin-playwright": { decision: "no-go-default-1.0", pilot: "E2E positive/negative passed; separated from matching Vitest unit cases" },
      "eslint-plugin-security": { decision: "no-go-default-1.0", pilot: "not run; heuristic hotspots require triage and no atomic obligation is accepted" },
    },
    runtime: process.version,
    versions: Object.fromEntries(Object.keys(pinned).map((name) => [name, installedVersion(require, name)])),
    node: {
      configuredEngines: ">=20.19",
      results: nodeLint,
      overlap: {
        candidate: "n/no-missing-import",
        existing: "import-x/no-unresolved",
        sameMissingRelativeImportReportedByBoth: nodeLint[2].ruleIds.includes("n/no-missing-import") && nodeLint[2].ruleIds.includes("import-x/no-unresolved"),
      },
    },
    jsxA11y: {
      result: "static JSX alt-text signal; does not establish rendered DOM accessibility",
      results: a11yLint,
      existingReactControl: "react/jsx-no-undef",
    },
    playwright: {
      results: testLint,
      overlap: {
        candidate: "playwright/no-conditional-expect",
        existing: "vitest/no-conditional-expect",
        e2eAndVitestPositiveAndNegativeScopesAreIsolated: testLint[0].ruleIds.includes("playwright/no-conditional-expect") &&
          testLint[1].ruleIds.length === 0 && testLint[2].ruleIds.includes("vitest/no-conditional-expect") && testLint[3].ruleIds.length === 0,
      },
    },
  };
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ output, status: evidence.status, versions: evidence.versions }, null, 2)}\n`);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
