import path from "node:path";

import { proposeTestingSystemMigration } from "@monoatlas/analyzer/architecture";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseTestingMigrationArguments, runTestingMigrationCommand } from "#cli/commands/testing-migrate.js";

vi.mock(import("@monoatlas/analyzer"), () => ({ applyRepositoryChangePlan: vi.fn() }));
vi.mock(import("@monoatlas/analyzer/workspace"), () => ({
  planRepositoryChange: vi.fn(),
  saveRepositoryChangePlan: vi.fn(),
}));

const analyzer = await import("@monoatlas/analyzer");
const workspace = await import("@monoatlas/analyzer/workspace");

const migration = proposeTestingSystemMigration({
  apiVersion: "monoatlas.testing-system/v2",
  convention: "owner-mirror/v1",
  vitestPolicy: null,
  owners: [{ owner: "repository", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
  suites: [{
    id: "vitest-main", owner: "repository", kind: "unit", runner: "vitest", runnerVersion: "5.1.2", bridgeVersion: null,
    cwd: ".", config: null, command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["inventory", "discovery", "results"],
    files: { include: ["tests/**/*.test.ts"], exclude: [] }, timeoutMs: 30_000, environment: "node", participants: [],
    variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["all"] }], prerequisites: [],
    coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
  }],
  gates: [], requirements: [], quarantine: [], deviations: [],
});
const plan = {
  apiVersion: "monoatlas.change-plan/v3",
  status: "reviewable",
  id: "plan-id",
  root: "/repo",
  executable: false,
  choices: { effective: [] },
  boundaries: [],
  moduleBoundaries: { before: [], after: [] },
  operations: [
    { kind: "update-config", path: ".monoatlas/config.yaml", automatic: true, reason: { code: "testing-system-migration" },
      configurationFiles: [{ path: ".monoatlas/config.yaml", sourceFingerprint: "source" },
        { path: ".monoatlas/secondary.yaml", sourceFingerprint: "secondary" }] },
    { kind: "update-file", path: ".monoatlas/AGENTS.md", automatic: true, reason: { code: "testing-agent-guide-refresh" } },
  ],
  tasks: [],
  blockers: [],
  impact: { publicEntrypoints: [], consumers: [], imports: [], analysis: "not-run" },
  limitations: [],
  scope: { path: ".", kind: "repository" },
  change: { kind: "migrate-testing-system", migrationChoice: "preserve" },
  targetContract: { catalogVersion: 1, workspaces: {}, applications: {}, packages: {}, unmanaged: {}, tooling: {} },
  preconditions: [],
  fingerprints: { configuration: "configuration", catalog: "catalog", files: "files" },
  policies: { controls: [], requiresSeparateReview: false },
  monorepoChange: { apiVersion: "monoatlas.monorepo-change/v1", kind: "migrate-testing-system", consumers: [],
    configurationPaths: [], testingSystemMigration: migration, agentGuide: { path: ".monoatlas/AGENTS.md", action: "refreshed" } },
} satisfies ReturnType<typeof workspace.planRepositoryChange>;
const currentMigration = proposeTestingSystemMigration(migration.target);
const currentPlan = { ...plan, operations: [], tasks: [], blockers: [],
  monorepoChange: { ...plan.monorepoChange, testingSystemMigration: currentMigration } };

describe("tests migrate command", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(workspace.planRepositoryChange).mockReturnValue(plan);
    vi.mocked(workspace.saveRepositoryChangePlan).mockReturnValue({ path: "migration-plan.json", id: "plan-id" });
    vi.mocked(analyzer.applyRepositoryChangePlan).mockResolvedValue({ ok: true, status: "completed" } as Awaited<ReturnType<typeof analyzer.applyRepositoryChangePlan>>);
  });

  it("parses preserve and recommended choices, apply, and save options", () => {
    expect(parseTestingMigrationArguments([])).toEqual({ choice: "preserve", apply: false });
    expect(parseTestingMigrationArguments(["--profile=recommended", "--apply", "--save", "plan.json"]))
      .toEqual({ choice: "recommended", apply: true, save: "plan.json" });
    expect(() => parseTestingMigrationArguments(["--profile", "latest"])).toThrow("must be preserve or recommended");
    expect(() => parseTestingMigrationArguments(["--apply", "--apply"])).toThrow("only be supplied once");
  });

  it("previews migration and refresh impact without applying it by default", async () => {
    const write = vi.fn<(line: string) => void>();
    const result = await runTestingMigrationCommand({ root: "/repo", repositoryRoot: "/repo", forwarded: [], write });

    expect(workspace.planRepositoryChange).toHaveBeenCalledWith({ root: "/repo", change: { kind: "migrate-testing-system", migrationChoice: "preserve" } });
    expect(analyzer.applyRepositoryChangePlan).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, operation: "migrate", choice: "preserve", agentGuide: { action: "refreshed" }, application: null });
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ migration, plan: { id: "plan-id" } });
  });

  it("saves the reviewed plan and applies only after explicit selection", async () => {
    const write = vi.fn<(line: string) => void>();
    const repositoryRoot = process.cwd();
    const result = await runTestingMigrationCommand({ root: repositoryRoot, repositoryRoot, forwarded: [
      "--profile", "recommended", "--save", "migration-plan.json", "--apply",
    ], write });

    expect(workspace.saveRepositoryChangePlan).toHaveBeenCalledWith({ root: repositoryRoot, plan, target: "migration-plan.json" });
    expect(analyzer.applyRepositoryChangePlan).toHaveBeenCalledWith({ root: repositoryRoot, plan });
    expect(result).toMatchObject({ ok: true, choice: "recommended", saved: { path: "migration-plan.json" }, application: { status: "completed" } });
  });

  it("reports an already-current system without trying to apply an empty plan", async () => {
    vi.mocked(workspace.planRepositoryChange).mockReturnValue(currentPlan);
    const root = process.cwd();
    const result = await runTestingMigrationCommand({ root, repositoryRoot: root, forwarded: ["--apply"], write: vi.fn() });

    expect(analyzer.applyRepositoryChangePlan).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, status: "current", exitCode: 0, migration: { status: "current" }, application: null });
  });

  it("protects guide and nested configuration paths from --output even during preview", async () => {
    const root = process.cwd();
    const guideConflict = await runTestingMigrationCommand({ root, repositoryRoot: root, forwarded: [], write: vi.fn(),
      reportPath: path.join(root, ".monoatlas/AGENTS.md") });
    const configurationConflict = await runTestingMigrationCommand({ root, repositoryRoot: root, forwarded: [], write: vi.fn(),
      reportPath: path.join(root, ".monoatlas/secondary.yaml") });

    expect(guideConflict).toMatchObject({ ok: false, exitCode: 2, errors: [{ code: "OUTPUT_CONFLICT", message: expect.stringContaining("--output") }] });
    expect(configurationConflict).toMatchObject({ ok: false, exitCode: 2, errors: [{ code: "OUTPUT_CONFLICT", message: expect.stringContaining("--output") }] });
    expect(analyzer.applyRepositoryChangePlan).not.toHaveBeenCalled();
  });

  it("protects --save from migration outputs and returns configuration failures with exit code 2", async () => {
    const root = process.cwd();
    const saveConflict = await runTestingMigrationCommand({ root, repositoryRoot: root, forwarded: ["--save", ".monoatlas/AGENTS.md"], write: vi.fn() });
    const sameOutputConflict = await runTestingMigrationCommand({ root, repositoryRoot: root, forwarded: ["--save", "migration-report.json"], write: vi.fn(),
      reportPath: path.join(root, "migration-report.json") });
    vi.mocked(workspace.planRepositoryChange).mockReturnValue({ ...plan, status: "blocked", blockers: [{ code: "invalid-config", message: "Fix the testing declaration." }] });
    const blocked = await runTestingMigrationCommand({ root, repositoryRoot: root, forwarded: [], write: vi.fn() });

    expect(saveConflict).toMatchObject({ ok: false, exitCode: 2, errors: [{ code: "OUTPUT_CONFLICT", message: expect.stringContaining("--save") }] });
    expect(sameOutputConflict).toMatchObject({ ok: false, exitCode: 2, errors: [{ code: "OUTPUT_CONFLICT", message: expect.stringContaining("--save and --output") }] });
    expect(workspace.saveRepositoryChangePlan).not.toHaveBeenCalled();
    expect(blocked).toMatchObject({ ok: false, status: "blocked", exitCode: 2 });
  });
});
