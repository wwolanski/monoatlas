import fs from "node:fs";
import path from "node:path";

import type { Reporter } from "vitest/node";

interface ProfileConfig {
  name?: unknown;
  pool?: unknown;
  isolate?: unknown;
  fileParallelism?: unknown;
  sequence?: { concurrent?: unknown };
  maxWorkers?: unknown;
  maxConcurrency?: unknown;
  coverage?: { enabled?: unknown; provider?: unknown };
}

interface ProfileProject {
  name?: unknown;
  config: ProfileConfig;
}

interface ProfileVitest {
  projects: readonly ProfileProject[];
  config: ProfileConfig;
}

interface ProfileTestModule {
  moduleId: string;
  project?: { config?: ProfileConfig; name?: unknown };
}

interface VitestCase {
  id: string;
  module: { moduleId: string };
  name: string;
  fullName: string;
  project?: { name: string };
  options?: { fails?: boolean; mode?: string };
  result(): { state: string; duration?: number; errors?: readonly { message?: string; stack?: string }[] };
  diagnostic(): { retryCount?: number; repeatCount?: number; duration?: number } | undefined;
}

interface ProfileContext {
  runId: string;
  suiteId: string;
  variantId: string;
  shard: string;
  root: string;
  inputFingerprint: string | null;
  runnerVersion: string | null;
  adapterVersion: string | null;
}

interface ResolvedProject {
  name: string | null;
  config: ProfileConfig;
  modules: Map<string, { startedAtMs: number; endedAtMs: number }>;
  identityCollision?: boolean;
}

function parseProfileContext(value: string | undefined): ProfileContext | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<ProfileContext>;
    if (typeof parsed.runId !== "string" || typeof parsed.suiteId !== "string" ||
      typeof parsed.variantId !== "string" || typeof parsed.shard !== "string" ||
      typeof parsed.root !== "string" || !path.isAbsolute(parsed.root) ||
      !(typeof parsed.inputFingerprint === "string" || parsed.inputFingerprint === null) ||
      !(typeof parsed.runnerVersion === "string" || parsed.runnerVersion === null) ||
      !(typeof parsed.adapterVersion === "string" || parsed.adapterVersion === null)) return null;
    return parsed as ProfileContext;
  } catch {
    return null;
  }
}

function projectName(project: { config?: { name?: unknown }; name?: unknown } | undefined): string | null {
  const name = project?.config?.name ?? project?.name;
  return typeof name === "string" && name.length > 0 ? name : null;
}

function projectSettings(config: ProfileConfig, runnerVersion: string | null) {
  const knownDefaults = runnerVersion === "5.1.2";
  const resolved = config;
  const coverage = resolved.coverage;
  const coverageMode = coverage?.enabled === false ? "none"
    : coverage?.enabled === true && typeof coverage.provider === "string" ? coverage.provider : null;
  const maxWorkers = resolved.maxWorkers;
  const maxConcurrency = resolved.maxConcurrency;
  return {
    settings: {
      pool: typeof resolved.pool === "string" ? resolved.pool : null,
      isolate: typeof resolved.isolate === "boolean" ? resolved.isolate : null,
      fileParallelism: typeof resolved.fileParallelism === "boolean" ? resolved.fileParallelism : knownDefaults ? true : null,
      sequenceConcurrent: typeof resolved.sequence?.concurrent === "boolean" ? resolved.sequence.concurrent : knownDefaults ? false : null,
      maxWorkers: typeof maxWorkers === "number" || typeof maxWorkers === "string" ? maxWorkers : null,
      maxConcurrency: typeof maxConcurrency === "number" && Number.isFinite(maxConcurrency) ? maxConcurrency : null,
    },
    coverageMode,
  };
}

/** Capture the final Vitest test-case objects, including retry metadata. */
export default class VitestAttemptReporter implements Reporter {
  private readonly profileContext = parseProfileContext(process.env.MONOATLAS_VITEST_PROFILE_CONTEXT);
  private readonly projects = new Map<string, ResolvedProject>();
  private readonly limitations: string[] = [];
  private readonly activeProjectKeys = new Set<string>();

  onInit(vitest: ProfileVitest): void {
    if (!this.profileContext) return;
    for (const project of vitest.projects) {
      const config = project.config;
      const name = projectName(project);
      const key = name ?? "<default>";
      if (this.projects.has(key)) {
        this.projects.get(key)!.identityCollision = true;
        this.limitations.push(`Vitest has multiple selected projects without unique names for project identity "${key}".`);
      } else this.projects.set(key, { name, config, modules: new Map() });
    }
    if (this.projects.size === 0) {
      const config = vitest.config;
      this.projects.set("<default>", { name: null, config, modules: new Map() });
    }
  }

  onTestModuleStart(testModule: ProfileTestModule): void {
    if (!this.profileContext) return;
    const project = this.projectFor(testModule);
    if (!project) return;
    this.activeProjectKeys.add(project.name ?? "<default>");
    project.modules.set(testModule.moduleId, { startedAtMs: Date.now(), endedAtMs: 0 });
  }

  onTestModuleEnd(testModule: ProfileTestModule): void {
    if (!this.profileContext) return;
    const project = this.projectFor(testModule);
    if (!project) return;
    this.activeProjectKeys.add(project.name ?? "<default>");
    const timing = project.modules.get(testModule.moduleId);
    if (timing) timing.endedAtMs = Date.now();
  }

  onTestRunEnd(_testModules: readonly ProfileTestModule[], _unhandledErrors: readonly unknown[], reason: string): void {
    if (!this.profileContext || !process.env.MONOATLAS_VITEST_PROFILE_REPORT) return;
    for (const testModule of _testModules) {
      const project = this.projectFor(testModule);
      if (project) this.activeProjectKeys.add(project.name ?? "<default>");
    }
    const profileComplete = reason !== "interrupted";
    const selectedProjects = [...this.projects].filter(([key]) => this.activeProjectKeys.has(key));
    const projects = selectedProjects.length ? selectedProjects : [...this.projects];
    const records = projects.map(([, project]) => {
      const { settings, coverageMode } = projectSettings(project.config, this.profileContext!.runnerVersion);
      const profileSettings = project.identityCollision ? {
        pool: null, isolate: null, fileParallelism: null, sequenceConcurrent: null, maxWorkers: null, maxConcurrency: null,
      } : settings;
      const modules = [...project.modules].flatMap(([moduleId, timing]) => {
        if (timing.endedAtMs < timing.startedAtMs) return [];
        const relative = path.relative(this.profileContext!.root, path.resolve(moduleId)).split(path.sep).join("/");
        if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) {
          this.limitations.push(`Vitest module timing was omitted because its path is outside the repository root.`);
          return [];
        }
        return [{ moduleId: relative, ...timing }];
      });
      return {
        schemaVersion: 1,
        identity: {
          runId: this.profileContext!.runId,
          suiteId: this.profileContext!.suiteId,
          variantId: this.profileContext!.variantId,
          shard: this.profileContext!.shard,
          projectId: project.name,
        },
        inputFingerprint: this.profileContext!.inputFingerprint,
        runnerVersion: this.profileContext!.runnerVersion,
        adapterVersion: this.profileContext!.adapterVersion,
        settings: profileSettings,
        coverageMode,
        complete: profileComplete && !project.identityCollision,
        modules,
        ...(this.limitations.length ? { limitations: [...new Set(this.limitations)] } : {}),
      };
    });
    fs.writeFileSync(process.env.MONOATLAS_VITEST_PROFILE_REPORT, `${JSON.stringify({ schemaVersion: 1, records })}\n`);
  }

  private projectFor(testModule: ProfileTestModule): ResolvedProject | undefined {
    const name = projectName(testModule.project);
    return this.projects.get(name ?? "<default>");
  }

  onTestCaseResult(testCase: VitestCase): void {
    if (this.profileContext) this.activeProjectKeys.add(projectName(testCase.project) ?? "<default>");
    const result = testCase.result();
    const diagnostic = testCase.diagnostic();
    const record = {
      id: testCase.id,
      moduleId: testCase.module.moduleId,
      name: testCase.name,
      fullName: testCase.fullName,
      project: testCase.project?.name ?? null,
      expectedFailure: testCase.options?.fails === true,
      mode: testCase.options?.mode,
      diagnostic: diagnostic ? {
        retryCount: diagnostic.retryCount,
        repeatCount: diagnostic.repeatCount,
        duration: diagnostic.duration,
      } : null,
      result: {
        state: result.state,
        duration: result.duration,
        errors: result.errors?.map(({ message, stack }) => ({ message, stack })) ?? [],
      },
    };
    fs.appendFileSync(process.env.MONOATLAS_VITEST_ATTEMPT_REPORT!, `${JSON.stringify(record)}\n`);
  }
}
