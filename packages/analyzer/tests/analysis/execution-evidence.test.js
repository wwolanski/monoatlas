import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { analyzeRepository } from "@repoatlas/analyzer";
import { getControlCoverage } from "@repoatlas/analyzer/architecture";
import { materializeRepositoryConfig } from "@repoatlas/analyzer/config";
import { checkReferenceStructure } from "@/infrastructure/repository/checks/reference-structure.js";

const roots = [];
const architecture = {
  profile: "feature-layered",
  version: 2,
};

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-execution-evidence-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/app/main.ts"), 'import "../shared/ui/styles/globals.css";\n');
  fs.mkdirSync(path.join(root, "src/shared/ui/styles"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/shared/ui/styles/globals.css"), "/* Global document styles. */\n");
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/features/orders/index.ts"), "export {};\n");
  return root;
}

function check(root, options = {}) {
  let evidence;
  const diagnostics = checkReferenceStructure({
    root,
    architecture,
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    ...options,
  }, { onEvidence: (value) => { evidence = value; } });
  return { diagnostics, evidence };
}

function writeConfig(root, contents) {
  fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), stringify(
    materializeRepositoryConfig(parse(contents), { featureNames: ["orders"] }),
  ));
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("execution evidence", () => {
  it("reports sorted observed paths for native structural checks", () => {
    const root = createRoot();

    const first = check(root);
    const second = check(root);

    expect(first.diagnostics).toEqual([]);
    expect(first.evidence.coverage).toBe("observed");
    expect(first.evidence.paths).toContain("src/features/orders/index.ts");
    expect(first.evidence.paths).toEqual([...first.evidence.paths].sort());
    expect(second.evidence).toEqual(first.evidence);
  });

  it("observes only the existing alternative public entrypoint", () => {
    const root = createRoot();
    fs.renameSync(path.join(root, "src/features/orders/index.ts"), path.join(root, "src/features/orders/index.js"));

    const { diagnostics, evidence } = check(root, {
      rules: { "BOUNDARY-007": { options: { entrypoints: ["index.ts", "index.js"] } } },
    });

    expect(diagnostics).toEqual([]);
    expect(evidence.paths).toContain("src/features/orders/index.js");
    expect(evidence.paths).not.toContain("src/features/orders/index.ts");
  });

  it("keeps a finding path in observed scope while ignores and rule exceptions remove paths", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src/features/orders/hooks"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/hooks/use-orders.ts"), "export {};\n");
    fs.mkdirSync(path.join(root, "src/features/orders/ignored"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/ignored/ignored.ts"), "export {};\n");

    const { diagnostics, evidence } = check(root, {
      ignores: ["src/features/orders/ignored/**"],
      rules: { "STRUCTURE-006": { exceptions: ["src/features/orders/hooks", "src/features/orders/hooks/**"] } },
    });

    expect(diagnostics).toEqual([]);
    expect(evidence.paths).not.toContain("src/features/orders/hooks/use-orders.ts");
    expect(evidence.paths).not.toContain("src/features/orders/ignored/ignored.ts");

    const findingRoot = createRoot();
    fs.mkdirSync(path.join(findingRoot, "src/features/orders/hooks"), { recursive: true });
    fs.writeFileSync(path.join(findingRoot, "src/features/orders/hooks/use-orders.ts"), "export {};\n");
    const finding = check(findingRoot);
    expect(finding.diagnostics).toHaveLength(1);
    expect(finding.evidence.paths).toContain("src/features/orders/hooks");
  });

  it("does not emit observations when every structural rule is disabled or there is no profile", () => {
    const root = createRoot();
    let calls = 0;
    const onEvidence = () => { calls += 1; };

    expect(checkReferenceStructure({ root, architecture: null }, { onEvidence })).toEqual([]);
    expect(checkReferenceStructure({
      root,
      architecture,
      paths: { source: "src", features: "src/features" },
      rules: Object.fromEntries(["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "PLACEMENT-003"].map((ruleId) => [ruleId, false])),
    }, { onEvidence })).toEqual([]);
    expect(calls).toBe(0);
  });

  it("records the shared native executor separately for each structural rule", async () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "evidence-fixture" }));
    writeConfig(root, `
architecture:
  version: 2
paths:
  source: src
  features: src/features
  packages: null
  tests: null
  tsconfig: null
tools:
  eslint: { enabled: false }
  typecheck: { enabled: false }
  knip: { enabled: false }
`);

    const result = await analyzeRepository({ root, command: "repo" });
    const record = result.execution.records.find((item) => item.executor.rule === "reference-structure");
    expect(result.apiVersion).toBe("repoatlas.analysis/v1");
    expect(result.coverage).toMatchObject({ apiVersion: "repoatlas.control-coverage/v1", scope: { kind: "repository" }, analysis: { status: "recorded" } });
    for (const ruleId of ["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "PLACEMENT-003"]) {
      const coverage = result.coverage.rules.find((rule) => rule.ruleId === ruleId);
      expect(coverage.status).toBe("unknown");
      expect(coverage.executors.find(({ executor }) => executor.rule === "reference-structure").evidence)
        .toContainEqual(expect.objectContaining({ status: "completed" }));
      for (const executor of coverage.executors.filter(({ executor }) => executor.rule !== "reference-structure")) {
        expect(executor.evidence).toEqual([]);
      }
    }
    expect(result.coverage.rules.find((rule) => rule.ruleId === "TYPECHECK-001").status).toBe("provider-disabled");
    for (const ruleId of ["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038"]) {
      expect(result.coverage.rules.find((rule) => rule.ruleId === ruleId).status).toBe("provider-disabled");
      expect(result.execution.records.some((record) => record.ruleId === ruleId)).toBe(false);
    }

    expect(record).toMatchObject({
      executor: { provider: "repoatlas", integration: "native", rule: "reference-structure" },
      status: "completed",
      scope: {
        kind: "paths",
        coverage: "unknown",
        paths: [],
        description: expect.stringContaining("Resolved required architecture paths"),
      },
    });

    const ruleIds = ["STRUCTURE-005", "STRUCTURE-007"];
    const definitions = ruleIds.map((code) => ({ code, executors: [record.executor] }));
    for (const inspectedPath of ["src/features/orders", "src/features/orders/index.ts"]) {
      const pathCoverage = getControlCoverage({
        rules: ruleIds,
        definitions,
        controls: Object.fromEntries(ruleIds.map((code) => [code, { enabled: true }])),
        availableExecutors: [record.executor],
        execution: result.execution,
        path: inspectedPath,
      });
      expect(pathCoverage.rules.map(({ status }) => status)).toEqual(["unknown", "unknown"]);
    }
  });

  it("reports source and test symbolic links once each when both native scanners inspect them", async () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "client/src/app"), { recursive: true });
    fs.mkdirSync(path.join(root, "client/src/shared"), { recursive: true });
    fs.mkdirSync(path.join(root, "client/src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/src/app/main.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, "client/src/features/orders/index.ts"), "export {};\n");
    fs.mkdirSync(path.join(root, "client/tests"), { recursive: true });
    fs.mkdirSync(path.join(root, "link-target"));
    fs.symlinkSync(path.join(root, "link-target"), path.join(root, "client/src/shared/source-link"), "dir");
    fs.symlinkSync(path.join(root, "link-target"), path.join(root, "client/tests/test-link"), "dir");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "symlink-fixture" }));
    writeConfig(root, `
architecture:
  version: 2
paths:
  source: client/src
  features: client/src/features
  packages: null
  tests: client/tests
  tsconfig: null
applications:
  client:
    kind: react-client
    root: client
    testing: { runner: vitest, layout: mirrored, environment: jsdom, coverage: v8 }
tools:
  eslint: { enabled: false }
  typecheck: { enabled: false }
  knip: { enabled: false }
`);

    const result = await analyzeRepository({ root, command: "repo" });
    const findings = result.diagnostics.filter((item) => item.ruleId === "STRUCTURE-003");

    expect(result.errors).toEqual([]);
    expect(findings.map(({ location }) => location.file).sort()).toEqual([
      "client/src/shared/source-link",
      "client/tests/test-link",
    ]);
  });

  it("does not report no-op structural checks as completed when profile is absent or the path is excepted", async () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "evidence-fixture" }));
    writeConfig(root, `
paths:
  source: src
  features: null
  packages: null
  tests: null
  tsconfig: null
tools:
  eslint: { enabled: false }
  typecheck: { enabled: false }
  knip: { enabled: false }
rules:
  STRUCTURE-001:
    exceptions: [src]
`);

    const result = await analyzeRepository({ root, command: "repo" });

    expect(result.execution.records.map((record) => record.executor.rule)).not.toContain("reference-structure");
    expect(result.execution.records.map((record) => record.executor.rule)).not.toContain("source-directory");
  });

  it("does not turn an invoked provider startup failure into a successful analysis", async () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "evidence-fixture" }));
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".repoatlas/knip.json"), "{");
    writeConfig(root, `
paths:
  source: src
  features: null
  packages: null
  tests: null
  tsconfig: null
tools:
  eslint: { enabled: false }
  typecheck: { enabled: false }
  knip: { enabled: true, config: ".repoatlas/knip.json" }
`);

    const result = await analyzeRepository({ root, command: "dead-code" });
    const record = result.execution.records.find((item) => item.executor.rule === "files");

    expect(result.execution.apiVersion).toBe("repoatlas.execution/v1");
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({ stage: "dead-code", message: expect.stringContaining("Error parsing") }));
    expect(result.coverage.rules.find((rule) => rule.ruleId === "DEAD-001").status).toBe("failed");
    expect(record).toMatchObject({
      executor: { provider: "knip", integration: "cli", rule: "files" },
      status: "failed",
      scope: { kind: "repository", paths: [], coverage: "unknown" },
      error: expect.stringContaining("Error parsing"),
    });
  });
});
