import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { analyzeRepository } from "@repoatlas/analyzer";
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
  fs.writeFileSync(path.join(root, "src/app/main.ts"), "export {};\n");
  fs.mkdirSync(path.join(root, "src/shared"), { recursive: true });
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
  it("reports sorted observed paths for the actual STRUCTURE-002 checks", () => {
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
      rules: { "ARCH-007": { options: { entrypoints: ["index.ts", "index.js"] } } },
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
      rules: { "STRUCTURE-002": { exceptions: ["src/features/orders/hooks", "src/features/orders/hooks/**"] } },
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

  it("does not emit observations when the rule is disabled or there is no profile", () => {
    const root = createRoot();
    let calls = 0;
    const onEvidence = () => { calls += 1; };

    expect(checkReferenceStructure({ root, architecture: null }, { onEvidence })).toEqual([]);
    expect(checkReferenceStructure({
      root,
      architecture,
      paths: { source: "src", features: "src/features" },
      rules: { "STRUCTURE-002": false },
    }, { onEvidence })).toEqual([]);
    expect(calls).toBe(0);
  });

  it("includes STRUCTURE-002's observed scope in the analyzer execution ledger", async () => {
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
    expect(result.coverage.rules.find((rule) => rule.ruleId === "STRUCTURE-002")).toMatchObject({ status: "unknown", executors: [{ evidence: [expect.objectContaining({ status: "completed" })] }] });
    expect(result.coverage.rules.find((rule) => rule.ruleId === "TYPECHECK-001").status).toBe("provider-disabled");

    expect(record).toMatchObject({
      executor: { provider: "repoatlas", integration: "native", rule: "reference-structure" },
      status: "completed",
      scope: {
        kind: "paths",
        coverage: "observed",
        paths: expect.arrayContaining(["src/features/orders/index.ts"]),
        description: expect.stringContaining("general required-file coverage"),
      },
    });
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
