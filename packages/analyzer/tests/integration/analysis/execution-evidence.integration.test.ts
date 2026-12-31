/*
 * @scenario-id monoatlas-analyzer-analysis-execution-evidence
 * @targets package:analyzer
 * @scenario reports sorted observed paths for native structural checks
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: reports sorted observed paths for native structural checks
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { checkReferenceStructure } from "#src/features/analysis/composition/operations/reference-structure.js";
import { analyzeRepository } from "@monoatlas/analyzer";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];
const architecture = {
  profile: "feature-layered" as const,
  version: 2 as const,
};
type StructureObserver = NonNullable<Parameters<typeof checkReferenceStructure>[1]>["onEvidence"];
type StructureEvidence = Parameters<NonNullable<StructureObserver>>[0];
type StructureOptions = Omit<Parameters<typeof checkReferenceStructure>[0], "root">;
type TestExecutionRecord = {
  ruleId?: string;
  executor: { provider: string; integration: string; rule: string };
  status: string;
  scope: { kind: string; coverage: string; paths: string[] };
  owner?: { kind: string; applicationId?: string };
  error?: { kind?: string; message?: string };
};

function isExecutionRecord(value: unknown): value is TestExecutionRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (!record.executor || typeof record.executor !== "object" || !record.scope || typeof record.scope !== "object") return false;
  const executor = record.executor as Record<string, unknown>;
  const scope = record.scope as Record<string, unknown>;
  return typeof record.status === "string" && typeof executor.provider === "string" &&
    typeof executor.integration === "string" && typeof executor.rule === "string" &&
    typeof scope.kind === "string" && typeof scope.coverage === "string" && Array.isArray(scope.paths);
}

function executionRecords(value: unknown): TestExecutionRecord[] {
  if (!Array.isArray(value) || !value.every(isExecutionRecord)) {
    throw new TypeError("Analysis execution records should have the public execution record shape.");
  }
  return value;
}

function requiredEvidence(value: StructureEvidence | undefined): StructureEvidence {
  if (!value) throw new Error("An invoked structural checker should report observed evidence.");
  return value;
}

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-execution-evidence-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/app/main.ts"), 'import "../shared/ui/styles/globals.css";\n');
  fs.mkdirSync(path.join(root, "src/shared/ui/styles"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/shared/ui/styles/globals.css"), "/* Global document styles. */\n");
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/features/orders/index.ts"), "export {};\n");
  return root;
}

function check(root: string, options: StructureOptions = {}) {
  let evidence: StructureEvidence | undefined;
  const diagnostics = checkReferenceStructure({
    root,
    architecture,
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    ...options,
  }, { onEvidence: (value) => { evidence = value; } });
  return { diagnostics, evidence };
}

function writeConfig(root: string, contents: string) {
  fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
  const parsed: unknown = parse(contents);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("Expected a configuration mapping.");
  }
  const config = explicitFixtureConfig({ root: true, ...parsed }, { featureNames: ["orders"] });
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), stringify(config));
  const manifestPath = path.join(root, "package.json");
  const parsedManifest: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (parsedManifest === null || typeof parsedManifest !== "object" || Array.isArray(parsedManifest)) {
    throw new TypeError("Expected a package manifest object.");
  }
  const manifest = parsedManifest as Record<string, unknown>;
  const childRoots = Object.values(config.workspaces).map(({ root: workspaceRoot }) => workspaceRoot).filter((workspaceRoot) => workspaceRoot !== ".");
  if (childRoots.length) manifest.workspaces = childRoots;
  else delete manifest.workspaces;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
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
    expect(requiredEvidence(first.evidence).coverage).toBe("observed");
    expect(requiredEvidence(first.evidence).paths).toContain("src/features/orders/index.ts");
    expect(requiredEvidence(first.evidence).paths).toEqual([...requiredEvidence(first.evidence).paths].sort());
    expect(second.evidence).toEqual(first.evidence);
  });

  it("keeps unavailable Git coverage specific to the tracked-marker audit", () => {
    const root = createRoot();
    let markerCoverage: string | undefined;
    const diagnostics = checkReferenceStructure({ root, architecture,
      paths: { source: "src", features: "src/features", packages: null, tests: null },
    }, { onEvidence: (evidence) => { markerCoverage = evidence.markerAudit?.coverage; } });
    expect(diagnostics).toEqual([]);
    expect(markerCoverage).toBe("unknown");
  });

  it("observes only the existing alternative public entrypoint", () => {
    const root = createRoot();
    fs.renameSync(path.join(root, "src/features/orders/index.ts"), path.join(root, "src/features/orders/index.js"));

    const observed = check(root, {
      rules: { "BOUNDARY-007": { options: { entrypoints: ["index.ts", "index.js"] } } },
    });

    expect(observed.diagnostics).toEqual([]);
    const evidence = requiredEvidence(observed.evidence);
    expect(evidence.paths).toContain("src/features/orders/index.js");
    expect(evidence.paths).not.toContain("src/features/orders/index.ts");
  });

  it("keeps a finding path in observed scope while ignores and rule exceptions remove paths", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src/features/orders/hooks"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/hooks/use-orders.ts"), "export {};\n");
    fs.mkdirSync(path.join(root, "src/features/orders/ignored"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/ignored/ignored.ts"), "export {};\n");

    const observed = check(root, {
      ignores: ["src/features/orders/ignored/**"],
      rules: { "STRUCTURE-006": { exceptions: ["src/features/orders/hooks", "src/features/orders/hooks/**"] } },
    });

    expect(observed.diagnostics).toEqual([]);
    const evidence = requiredEvidence(observed.evidence);
    expect(evidence.paths).not.toContain("src/features/orders/hooks/use-orders.ts");
    expect(evidence.paths).not.toContain("src/features/orders/ignored/ignored.ts");

    const findingRoot = createRoot();
    fs.mkdirSync(path.join(findingRoot, "src/features/orders/hooks"), { recursive: true });
    fs.writeFileSync(path.join(findingRoot, "src/features/orders/hooks/use-orders.ts"), "export {};\n");
    const finding = check(findingRoot);
    expect(finding.diagnostics).toHaveLength(1);
    expect(requiredEvidence(finding.evidence).paths).toContain("src/features/orders/hooks");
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
      rules: Object.fromEntries(["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "STRUCTURE-014", "DEAD-006", "PLACEMENT-003"].map((ruleId) => [ruleId, false])),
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
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: root });
    execFileSync("git", ["config", "user.name", "MonoAtlas tests"], { cwd: root });
    execFileSync("git", ["add", "."], { cwd: root });
    execFileSync("git", ["commit", "-qm", "fixture"], { cwd: root });

    const result = await analyzeRepository({ root, command: "repo" });
    const records = executionRecords(result.execution.records);
    const record = records.find((item) => item.ruleId === "STRUCTURE-003");
    expect(result.apiVersion).toBe("monoatlas.analysis/v2");
    expect(result.coverage).toMatchObject({ apiVersion: "monoatlas.workspace-coverage/v1", repoWide: false });
    for (const ruleId of ["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "PLACEMENT-003"]) {
      expect(records).toEqual(expect.arrayContaining([
        expect.objectContaining({ ruleId, owner: expect.objectContaining({ kind: "application", applicationId: "client" }),
          status: "completed", scope: expect.objectContaining({ kind: "paths" }) }),
      ]));
    }
    for (const ruleId of ["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038"]) {
      expect(records.some((record) => record.ruleId === ruleId)).toBe(false);
    }

    expect(record).toMatchObject({
      owner: { kind: "application", applicationId: "client" },
      status: "completed",
      scope: {
        kind: "paths",
        coverage: expect.any(String),
        paths: expect.any(Array),
      },
    });

    for (const ruleId of ["STRUCTURE-005", "STRUCTURE-007"]) {
      const ownerRecord = records.find((entry) => entry.ruleId === ruleId);
      if (!ownerRecord) throw new Error(`Missing execution record for ${ruleId}.`);
      expect(ownerRecord).toMatchObject({ status: "completed", scope: { coverage: "observed" } });
      expect(ownerRecord.scope.paths.length).toBeGreaterThan(0);
    }
  });

  it("reports source and test symbolic links once each when both native scanners inspect them", async () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "client/src/app"), { recursive: true });
    fs.mkdirSync(path.join(root, "client/src/shared"), { recursive: true });
    fs.mkdirSync(path.join(root, "client/src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/src/app/main.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, "client/src/features/orders/index.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, "client/tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "ESNext", strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    fs.mkdirSync(path.join(root, "client/tests"), { recursive: true });
    fs.mkdirSync(path.join(root, "link-target"));
    fs.symlinkSync(path.join(root, "link-target"), path.join(root, "client/src/shared/source-link"), "dir");
    fs.symlinkSync(path.join(root, "link-target"), path.join(root, "client/tests/test-link"), "dir");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "symlink-fixture" }));
    fs.writeFileSync(path.join(root, "client/package.json"), JSON.stringify({ name: "symlink-client", private: true }));
    writeConfig(root, `
architecture:
  version: 2
paths:
  source: client/src
  features: client/src/features
  packages: null
  tests: client/tests
  tsconfig: null
typescript:
  projects: [client/tsconfig.json]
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
    expect(findings.map(({ location }) => location?.file ?? "").sort()).toEqual([
      "client/src/shared/source-link",
      "client/tests/test-link",
    ]);
  });

  it("does not report no-op structural checks as completed when profile is absent or the path is excepted", async () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "evidence-fixture" }));
    writeConfig(root, `
architecture: null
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

    const records = executionRecords(result.execution.records);
    expect(records.filter((record) => record.executor.rule === "reference-structure")
      .every((record) => record.status !== "completed")).toBe(true);
    expect(records.filter((record) => record.executor.rule === "source-directory")
      .every((record) => record.status !== "completed")).toBe(true);
  });

  it("does not turn an invoked provider startup failure into a successful analysis", async () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "evidence-fixture" }));
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{");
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
  knip: { enabled: true, config: ".monoatlas/knip.json" }
`);

    const result = await analyzeRepository({ root, command: "dead-code" });
    const record = executionRecords(result.execution.records).find((item) => item.executor.provider === "knip");
    if (!record) throw new Error("Knip failure should produce an execution record.");

    expect(result.execution.apiVersion).toBe("monoatlas.execution/v2");
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({ stage: "knip", message: expect.stringContaining("Knip JSON config") }));
    expect(record).toMatchObject({
      executor: { provider: "knip", integration: "cli", rule: "knip" },
      status: "failed",
      scope: { kind: "repository", paths: [], coverage: "unknown" },
      error: expect.objectContaining({ kind: "configuration", message: expect.stringContaining("Knip JSON config") }),
    });
  });
});
