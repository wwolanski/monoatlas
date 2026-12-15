import {
  createServerArchitecture,
  materializeArchitecture,
  materializeRepositoryConfig,
  repositoryConfigurationCatalog,
} from "@monoatlas/analyzer/architecture";

const clone = (value) => structuredClone(value);

const appArchitecture = materializeArchitecture({ version: 2 }, { featureNames: ["orders"] });
const tooling = materializeRepositoryConfig().tooling;
const retryPolicy = { retries: 0 };
const capabilities = { vitest: ["discovery", "results", "coverage"],
  "node-test": ["discovery", "results"], playwright: ["discovery", "results"], external: ["discovery", "results"] };

function suitePolicy(suite) {
  return { command: suite.command ?? null, retryPolicy: clone(retryPolicy), requiredCapabilities: [...capabilities[suite.runner]] };
}

const participants = (entries = []) => entries.map((entry) => ({
  owner: entry.owner ?? null, kind: entry.kind, resource: null, deployment: null,
  lifecycle: { start: null, readiness: null, cleanup: null },
}));

/** A complete installed-consumer fixture that exercises every v1 runner family. */
export function testingSystemFixture({ python = "python3", dotnet = "dotnet", pythonVersion, dotnetVersion,
  dotnetBuildRoot = null, nodeVersion = process.version.slice(1) } = {}) {
  const config = {
    catalogVersion: repositoryConfigurationCatalog.version,
    workspaces: {
      client: { root: "apps/storefront", manifest: "apps/storefront/package.json" },
      server: { root: "services/api", manifest: "services/api/package.json" },
      python: { root: "tools/python", manifest: null },
      dotnet: { root: "tools/dotnet", manifest: null },
      execbook: { root: "pilots/execbook", manifest: null },
    },
    applications: {
      storefront: {
        workspaceId: "client",
        profile: { id: "react-client", version: 1 },
        units: ["orders"],
        architecture: clone(appArchitecture),
        testing: null,
        scaffolding: null,
        rules: {},
      },
      api: {
        workspaceId: "server",
        profile: { id: "node-server", version: 1 },
        units: ["orders"],
        architecture: createServerArchitecture({ units: ["orders"] }),
        testing: null,
        scaffolding: null,
        rules: {},
      },
    },
    packages: {},
    unmanaged: {},
    technical: {
      python: { workspaceId: "python", language: "python", reason: "Python parser tool owned by the repository." },
      dotnet: { workspaceId: "dotnet", language: "csharp", reason: "C# analysis utility owned by the repository." },
      execbook: { workspaceId: "execbook", language: "javascript", reason: "Isolated fixture owner for a read-only ExecBook testing convention pilot." },
    },
    tooling: clone(tooling),
    testingSystem: {
      apiVersion: "monoatlas.testing-system/v1",
      convention: "owner-mirror/v1",
      owners: [
        { owner: "application:storefront", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "technical:python", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "technical:dotnet", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
        { owner: "technical:execbook", sourceRoots: ["scripts"], testRoot: "tests", management: "unmanaged",
          reason: "Isolated adoption pilot only; test level, private imports, selectors, and runtime are not yet declared." },
        { owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null },
      ],
      suites: [
        {
          id: "client-unit", owner: "application:storefront", kind: "unit", runner: "vitest", runnerVersion: "5.1.2", bridgeVersion: null,
          cwd: "apps/storefront", config: "apps/storefront/vitest.config.js", files: { include: ["apps/storefront/tests/src/features/orders/**/*.unit.test.js"], exclude: [] },
          timeoutMs: 120000, environment: "node", participants: participants(),
          variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }], prerequisites: [],
          coverage: { mode: "report", metrics: ["lines", "branches", "functions", "statements"], thresholds: {}, include: ["apps/storefront/src/**/*.js"], exclude: [] },
        },
        {
          id: "repository-unit", owner: "repository", kind: "unit", runner: "node-test", runnerVersion: nodeVersion, bridgeVersion: null,
          cwd: ".", config: null, files: { include: ["tests/scripts/**/*.unit.test.mjs"], exclude: [] },
          timeoutMs: 120000, environment: "node", participants: participants(),
          variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }], prerequisites: [],
          coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
        },
        {
          id: "server-unit", owner: "application:api", kind: "unit", runner: "node-test", runnerVersion: nodeVersion, bridgeVersion: null,
          cwd: "services/api", config: null, files: { include: ["services/api/tests/src/modules/orders/**/*.unit.test.mjs",
            "services/api/tests/src/modules/orders/**/*.integration.test.mjs"], exclude: [] },
          timeoutMs: 120000, environment: "node", participants: participants(),
          variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }], prerequisites: [],
          coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
        },
        {
          id: "browser-e2e", owner: "application:storefront", kind: "e2e", runner: "playwright", runnerVersion: "1.64.1", bridgeVersion: null,
          cwd: "apps/storefront", config: "apps/storefront/playwright.config.js", files: { include: ["apps/storefront/tests/e2e/**/*.e2e.test.js"], exclude: [] },
          timeoutMs: 120000, environment: "browser", participants: participants([{ owner: "application:api", kind: "mock" }]),
          variants: [{ id: "chromium", required: true, project: "chromium", platform: "any", shards: ["1/1"] }], prerequisites: [],
          coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
        },
        {
          id: "python-bridge", owner: "technical:python", kind: "unit", runner: "external", runnerVersion: `python/${pythonVersion}`, bridgeVersion: "monoatlas.test-bridge/v1",
          cwd: "tools/python", config: "tools/python/bridge.json", files: { include: ["tools/python/tests/**/test_*.py"], exclude: [] },
          timeoutMs: 120000, environment: "node", participants: participants(),
          command: { executable: python, args: ["bridge.py"] },
          variants: [{ id: "python-3", required: true, project: "python3", platform: "any", shards: ["1/1"] }], prerequisites: [],
          coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
        },
        {
          id: "csharp-bridge", owner: "technical:dotnet", kind: "unit", runner: "external", runnerVersion: `dotnet/${dotnetVersion}`, bridgeVersion: "monoatlas.test-bridge/v1",
          cwd: "tools/dotnet", config: "tools/dotnet/bridge.json", files: { include: ["tools/dotnet/tests/**/*.cs"], exclude: [] },
          timeoutMs: 120000, environment: "node", participants: participants(),
          command: { executable: dotnet, args: ["run", "--project", "bridge",
            ...(dotnetBuildRoot ? [`--property:BaseOutputPath=${dotnetBuildRoot}/bridge/bin/`, `--property:BaseIntermediateOutputPath=${dotnetBuildRoot}/bridge/obj/`] : []), "--"] },
          variants: [{ id: "net-10", required: true, project: "dotnet", platform: "any", shards: ["1/1"] }], prerequisites: [],
          coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
        },
      ].map((suite) => ({ ...suite, ...suitePolicy(suite) })),
      gates: [{
        id: "required-tests",
        scopeOwners: ["application:storefront", "application:api", "repository", "technical:python", "technical:dotnet"],
        requiredSuites: [
          { suite: "client-unit", variants: ["node"] },
          { suite: "repository-unit", variants: ["node"] },
          { suite: "server-unit", variants: ["node"] },
          { suite: "browser-e2e", variants: ["chromium"] },
          { suite: "python-bridge", variants: ["python-3"] },
          { suite: "csharp-bridge", variants: ["net-10"] },
        ],
        requiredCapabilities: [],
        policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false },
      }],
      requirements: [{ id: "ORDER-PERSISTED-001", owner: "application:storefront",
        description: "Order totals are persisted and remain stable after reload.", critical: true, variants: ["node"],
        review: { required: true, reviewer: "testing-system-acceptance", reviewedAt: "2026-11-11T00:00:00Z", scope: "Synthetic consumer proof of the order-total behavior contract." } }],
      quarantine: [],
      deviations: [],
    },
  };
  return config;
}

export function testingSystemSources() {
  const files = {
    "apps/storefront/package.json": JSON.stringify({
      name: "@fixture/storefront", version: "1.0.0", private: true, type: "module",
      scripts: { test: "vitest run" },
    }, null, 2) + "\n",
    "apps/storefront/vitest.config.js": `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { environment: "node", include: ["tests/**/*.unit.test.js"], coverage: { enabled: true, reporter: ["json"], include: ["src/**/*.js"] } } });\n`,
    "apps/storefront/playwright.config.js": `import { defineConfig } from "@playwright/test";\nexport default defineConfig({ testDir: "./tests/e2e", testMatch: "**/*.e2e.test.js", reporter: "list", projects: [{ name: "chromium", use: { browserName: "chromium" } }] });\n`,
    "apps/storefront/src/features/orders/total.js": `export function total(subtotal, tax) { return subtotal + tax; }\n`,
    "apps/storefront/tests/src/features/orders/total.unit.test.js": `/*\n * @scenario-id order-total-unit\n * @targets application:storefront\n * @covers ORDER-PERSISTED-001\n * @scenario An order total includes its tax.\n * @flow A subtotal and tax amount enter the total calculator.\n * @expect The computed order total is 22.\n */\nimport { test, expect } from "vitest";\nimport { total } from "../../../../src/features/orders/total.js";\n\ntest("adds tax to the order subtotal", () => { expect(total(20, 2)).toBe(22); });\n`,
    "apps/storefront/tests/e2e/order.e2e.test.js": `/*\n * @scenario-id order-result-visible\n * @targets application:storefront#unit:orders#responsibility:src/features/orders\n * @covers ORDER-PERSISTED-001\n * @scenario A submitted order keeps its total.\n * @flow A user submits the browser form → the mock /api/orders endpoint returns a total → the live result appears.\n * @expect The visible status reports the returned total of 22.\n */\nimport { test, expect } from "@playwright/test";\ntest("shows the saved order total returned by the API", async ({ page }) => {\n  await page.route("**/api/orders", (route) => route.fulfill({ json: { total: 22 } }));\n  await page.setContent('<form><label>Subtotal<input aria-label="Subtotal" value="20" /></label><button type="submit">Save order</button></form><output role="status"></output><script>document.querySelector("form").addEventListener("submit", async event => { event.preventDefault(); const response = await fetch("/api/orders", { method: "POST" }); const order = await response.json(); document.querySelector("output").textContent = String(order.total); });</script>');\n  await page.getByRole("button", { name: "Save order" }).click();\n  await expect(page.getByRole("status")).toHaveText("22");\n});\n`,
    "scripts/identity.js": `export function runnerName() { return "node-test"; }\n`,
    "tests/scripts/identity.unit.test.mjs": `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { runnerName } from "../../scripts/identity.js";\ntest("reports the repository test runner", () => assert.equal(runnerName(), "node-test"));\n`,
    "services/api/src/modules/orders/order.js": `export function orderTotal(subtotal, tax) { return subtotal + tax; }\n`,
    "services/api/tests/src/modules/orders/order.unit.test.mjs": `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { orderTotal } from "../../../../src/modules/orders/order.js";\ntest("adds tax to the server order subtotal", () => assert.equal(orderTotal(20, 2), 22));\n`,
    "services/api/tests/src/modules/orders/server-isolation.unit.test.mjs": `/*
 * @scenario-id server-isolation-trials
 * @targets application:api
 * @scenario Two server trials use independent endpoints and storage.
 * @flow Two ephemeral servers start → each stores an independent response → cleanup closes both.
 * @expect Ports and data directories are unique and preparation failure still closes the server.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

async function startTrial() {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-server-trial-"));
  const server = createServer(async (request, response) => {
    const body = await fs.readFile(path.join(data, "state.json")).catch(() => Buffer.from("{}"));
    if (request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      await fs.writeFile(path.join(data, "state.json"), Buffer.concat(chunks));
      response.end("saved");
    } else response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { data, server, port: server.address().port };
}

async function stopTrial(trial) {
  if (trial.server.listening) await new Promise((resolve, reject) => trial.server.close((error) => error ? reject(error) : resolve()));
  await fs.rm(trial.data, { recursive: true, force: true });
}

test("parallel server trials own ports and data and clean up after preparation errors", async () => {
  const first = await startTrial();
  let second;
  try {
    second = await startTrial();
    assert.notEqual(first.port, second.port);
    assert.notEqual(first.data, second.data);
    assert.equal(await (await fetch("http://127.0.0.1:" + first.port)).text(), "{}");
    assert.equal(await (await fetch("http://127.0.0.1:" + second.port)).text(), "{}");
    await fetch("http://127.0.0.1:" + first.port, { method: "POST", body: "{\\"trial\\":1}" });
    assert.equal(await (await fetch("http://127.0.0.1:" + first.port)).text(), "{\\"trial\\":1}");
    assert.equal(await (await fetch("http://127.0.0.1:" + second.port)).text(), "{}");
  } finally {
    await Promise.all([first, second].filter(Boolean).map(stopTrial));
  }

  const failedPreparation = await startTrial();
  await assert.rejects(async () => {
    try { throw new Error("simulated readiness failure"); }
    finally { await stopTrial(failedPreparation); }
  }, /simulated readiness failure/);
  assert.equal(failedPreparation.server.listening, false);
});
`,
    "tools/python/src/reader.py": `def read_total(subtotal, tax):\n    return subtotal + tax\n`,
    "tools/python/bridge.json": `{}\n`,
    "tools/python/tests/__init__.py": "",
    "tools/python/tests/src/__init__.py": "",
    "tools/python/tests/src/test_reader.py": `# @scenario-id python-order-total\n# @targets technical:python#responsibility:src\n# @scenario Python owner totals are calculated.\n# @flow subtotal plus tax.\n# @expect total equals 22.\n\nimport unittest\nfrom src.reader import read_total\n\nclass ReaderTests(unittest.TestCase):\n    def test_total(self):\n        self.assertEqual(read_total(20, 2), 22)\n`,
    "tools/python/bridge.py": `import json, os, pathlib, sys, time, unittest\n\nrequest = json.loads(pathlib.Path(os.environ["MONOATLAS_TEST_BRIDGE_INPUT"]).read_text())\noperation = os.environ["MONOATLAS_TEST_BRIDGE_OPERATION"]\nrepo_root = pathlib.Path.cwd().parent.parent\nselected = sorted(path.relative_to(repo_root).as_posix() for path in (repo_root / "tools/python/tests").rglob("test_*.py"))\nsuite = unittest.TestLoader().discover("tests", pattern="test_*.py")\ndef flatten(value):\n    for item in value:\n        if isinstance(item, unittest.TestSuite): yield from flatten(item)\n        else: yield item\nknown = list(flatten(suite))\nclass Result(unittest.TextTestResult):\n    records = []\n    def addSuccess(self, test): self.records.append((test, "passed", None)); super().addSuccess(test)\n    def addFailure(self, test, err): self.records.append((test, "failed", self._exc_info_to_string(err, test))); super().addFailure(test, err)\n    def addError(self, test, err): self.records.append((test, "failed", self._exc_info_to_string(err, test))); super().addError(test, err)\n    def addSkip(self, test, reason): self.records.append((test, "skipped", reason)); super().addSkip(test, reason)\nstart = time.time(); result = None\nif operation == "run": result = unittest.TextTestRunner(stream=sys.stderr, resultclass=Result).run(suite)\nrecords = []\nfor case in (result.records if result else []):\n    test, status, error = case\n    module = sys.modules[test.__class__.__module__]\n    filename = pathlib.Path(module.__file__).relative_to(repo_root).as_posix()\n    records.append({"caseId": test.id(), "file": filename, "title": test.shortDescription() or test.id(), "attempt": 1, "status": status, **({"error": error} if error else {})})\ndiscovered = []\nfor test in known:\n    module = sys.modules[test.__class__.__module__]\n    filename = pathlib.Path(module.__file__).relative_to(repo_root).as_posix()\n    discovered.append({"id": test.id(), "file": filename, "title": test.shortDescription() or test.id(), "project": "python3"})\nexit_code = 0 if result is None or result.wasSuccessful() else 1\nresponse = {"apiVersion": "monoatlas.test-bridge/v1", "runId": request["runId"], "tool": {"id": "python-unittest", "version": sys.version.split()[0]}, "scope": request["scope"], "fingerprint": request["fingerprint"], "discovery": {"level": "cases", "expectedFiles": selected, "selectedFiles": selected, "cases": discovered}, "attempts": records, "execution": {"status": "completed", "exitCode": exit_code, "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(start)), "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, "limitations": ["Python import and assertion semantics are outside the analyzer capability profile."]}\npathlib.Path(os.environ["MONOATLAS_TEST_BRIDGE_OUTPUT"]).write_text(json.dumps(response))\nsys.exit(exit_code)\n`,
    "tools/dotnet/src/Total.cs": `namespace Fixture;\npublic static class Total { public static int Add(int subtotal, int tax) => subtotal + tax; }\n`,
    "tools/dotnet/bridge.json": `{}\n`,
    "tools/dotnet/tests/src/TotalTests.cs": `// @scenario-id csharp-order-total\n// @targets technical:dotnet#responsibility:src\n// @scenario C# owner totals are calculated.\n// @flow subtotal plus tax.\n// @expect total equals 22.\nnamespace Fixture;\npublic static class TotalTests { public static void Main() { if (Total.Add(20, 2) != 22) throw new System.Exception("wrong total"); System.Console.WriteLine("TESTCASE:Fixture.TotalTests.Main"); } }\n`,
    "tools/dotnet/tests/Fixture.Tests.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup><ItemGroup><Compile Include="../src/Total.cs" Link="Total.cs" /></ItemGroup></Project>\n`,
    "tools/dotnet/bridge/Bridge.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup></Project>\n`,
    "tools/dotnet/bridge/Program.cs": `using System.Diagnostics;\nusing System.Text.Json;\n\nvar requestPath = Environment.GetEnvironmentVariable("MONOATLAS_TEST_BRIDGE_INPUT")!;\nvar outputPath = Environment.GetEnvironmentVariable("MONOATLAS_TEST_BRIDGE_OUTPUT")!;\nvar operation = Environment.GetEnvironmentVariable("MONOATLAS_TEST_BRIDGE_OPERATION")!;\nusing var request = JsonDocument.Parse(File.ReadAllText(requestPath));\nvar root = Environment.CurrentDirectory;\nvar repoRoot = Directory.GetParent(Directory.GetParent(root)!.FullName)!.FullName;\nvar selected = Directory.GetFiles(Path.Combine(root, "tests"), "*.cs", SearchOption.AllDirectories).Select(path => Path.GetRelativePath(repoRoot, path).Replace('\\\\', '/')).Order().ToArray();\nvar runId = request.RootElement.GetProperty("runId").GetString();\nvar scope = request.RootElement.GetProperty("scope");\nvar fingerprint = request.RootElement.GetProperty("fingerprint");\nvar started = DateTimeOffset.UtcNow; var exitCode = 0; string? stdout = null; string? stderr = null;\nif (operation == "run") {\n  var startInfo = new ProcessStartInfo("dotnet") { WorkingDirectory = root, RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };\n  startInfo.ArgumentList.Add("run"); startInfo.ArgumentList.Add("--project"); startInfo.ArgumentList.Add("tests/Fixture.Tests.csproj");\n  using var process = new Process { StartInfo = startInfo }; process.Start(); stdout = await process.StandardOutput.ReadToEndAsync(); stderr = await process.StandardError.ReadToEndAsync(); await process.WaitForExitAsync(); exitCode = process.ExitCode;\n}\nvar cases = new[] { new { id = "Fixture.TotalTests.Main", file = "tools/dotnet/tests/TotalTests.cs", title = "C# owner total test", project = "dotnet" } };\nvar attempts = new List<object>();\nif (operation == "run") { var emitted = (stdout ?? "").Contains("TESTCASE:Fixture.TotalTests.Main", StringComparison.Ordinal); attempts.Add(new { caseId = cases[0].id, file = cases[0].file, title = cases[0].title, attempt = 1, status = exitCode == 0 && emitted ? "passed" : "failed", error = exitCode == 0 && emitted ? null : (stderr ?? "") + (stdout ?? "") }); if (!emitted && exitCode == 0) exitCode = 1; }\nvar response = new { apiVersion = "monoatlas.test-bridge/v1", runId, tool = new { id = "dotnet-runner", version = Environment.Version.ToString() }, scope, fingerprint, discovery = new { level = "cases", expectedFiles = selected, selectedFiles = selected, cases }, attempts, execution = new { status = "completed", exitCode, startedAt = started.ToString("O"), finishedAt = DateTimeOffset.UtcNow.ToString("O") }, limitations = new[] { "C# import and assertion semantics are outside the analyzer capability profile." } };\nFile.WriteAllText(outputPath, JsonSerializer.Serialize(response)); Environment.ExitCode = exitCode;\n`,
  };
  files["apps/storefront/tests/e2e/order.e2e.test.js"] = files["apps/storefront/tests/e2e/order.e2e.test.js"]
    .replace("application:storefront#unit:orders#responsibility:src/features/orders", "application:storefront")
    .replace('fetch("/api/orders"', 'fetch("http://fixture.local/api/orders"');
  files["apps/storefront/tests/src/features/orders/total.unit.test.js"] = files["apps/storefront/tests/src/features/orders/total.unit.test.js"]
    .replace("@targets application:storefront\n", "@targets application:storefront#unit:orders#responsibility:src/features/orders\n");
  files["services/api/tests/src/modules/orders/order.unit.test.mjs"] = files["services/api/tests/src/modules/orders/order.unit.test.mjs"]
    .replace('import test from "node:test";', '/*\n * @scenario-id server-order-total-unit\n * @targets application:api#unit:orders#responsibility:src/modules/orders\n * @scenario An API order total includes its tax.\n * @flow A subtotal and tax amount enter the server order calculator.\n * @expect The computed order total is 22.\n */\nimport test from "node:test";');
  files["tools/python/tests/src/test_python_order_total.py"] = files["tools/python/tests/src/test_reader.py"];
  delete files["tools/python/tests/src/test_reader.py"];
  files["tools/dotnet/tests/src/CsharpOrderTotalTests.cs"] = files["tools/dotnet/tests/src/TotalTests.cs"];
  delete files["tools/dotnet/tests/src/TotalTests.cs"];
  files["tools/dotnet/bridge/Program.cs"] = files["tools/dotnet/bridge/Program.cs"]
    .replaceAll("tools/dotnet/tests/TotalTests.cs", "tools/dotnet/tests/src/CsharpOrderTotalTests.cs");
  files["tools/python/bridge.py"] = files["tools/python/bridge.py"]
    .replace("\n\nrequest =", "\n\nsys.dont_write_bytecode = True\nrequest =")
    .replace('discover("tests", pattern="test_*.py")', 'discover("tests", pattern="test_*.py", top_level_dir=".")')
    .replace('"id": "python-unittest"', '"id": "python"')
    .replace('"attempt": 1, "status": status', '"project": "python3", "attempt": 1, "status": status');
  files["tools/dotnet/bridge/Program.cs"] = files["tools/dotnet/bridge/Program.cs"]
    .replace("var root = Environment.CurrentDirectory;", "var root = Environment.CurrentDirectory;\nvar externalBuildRoot = Path.Combine(Path.GetTempPath(), \"monoatlas-dotnet-fixture-\" + Guid.NewGuid().ToString(\"N\"));")
    .replace('startInfo.ArgumentList.Add("tests/Fixture.Tests.csproj");',
      'startInfo.ArgumentList.Add("tests/Fixture.Tests.csproj");\n  startInfo.ArgumentList.Add("--property:BaseOutputPath=" + Path.Combine(externalBuildRoot, "tests", "bin") + Path.DirectorySeparatorChar);\n  startInfo.ArgumentList.Add("--property:BaseIntermediateOutputPath=" + Path.Combine(externalBuildRoot, "tests", "obj") + Path.DirectorySeparatorChar);')
    .replace('title = cases[0].title, attempt = 1', 'title = cases[0].title, project = "dotnet", attempt = 1')
    .replace('id = "dotnet-runner"', 'id = "dotnet"');
  files["tools/dotnet/tests/src/CsharpOrderTotalTests.cs"] = files["tools/dotnet/tests/src/CsharpOrderTotalTests.cs"].replace(
    "// @scenario-id csharp-order-total\n// @targets technical:dotnet#responsibility:src\n// @scenario C# owner totals are calculated.\n// @flow subtotal plus tax.\n// @expect total equals 22.\n",
    "/*\n * @scenario-id csharp-order-total\n * @targets technical:dotnet#responsibility:src\n * @scenario C# owner totals are calculated.\n * @flow subtotal plus tax.\n * @expect total equals 22.\n */\n");
  return files;
}
