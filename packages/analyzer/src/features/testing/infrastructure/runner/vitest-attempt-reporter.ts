import fs from "node:fs";
import path from "node:path";

import type { Reporter } from "vitest/node";

interface ProfileConfig {
  name?: unknown;
  environment?: unknown;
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
  schemaVersion: 1 | 2;
  runId: string;
  suiteId: string;
  variantId: string;
  shard: string;
  root: string;
  inputFingerprint: string | null;
  runnerVersion: string | null;
  adapterVersion: string | null;
  declaredEnvironment?: string | null;
}

interface ResolvedProject {
  name: string | null;
  config: ProfileConfig;
  modules: Map<string, { startedAtMs: number; endedAtMs: number; environment: string | null }>;
  projectEnvironment: { value: string | null; source: string | null };
  unavailableModules: Set<string>;
  identityCollision?: boolean;
}

function parseProfileContext(value: string | undefined): ProfileContext | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<ProfileContext>;
    const schemaVersion = parsed.schemaVersion ?? 1;
    if (typeof parsed.runId !== "string" || typeof parsed.suiteId !== "string" ||
      typeof parsed.variantId !== "string" || typeof parsed.shard !== "string" ||
      (schemaVersion !== 1 && schemaVersion !== 2) ||
      typeof parsed.root !== "string" || !path.isAbsolute(parsed.root) ||
      !(typeof parsed.inputFingerprint === "string" || parsed.inputFingerprint === null) ||
      !(typeof parsed.runnerVersion === "string" || parsed.runnerVersion === null) ||
      !(typeof parsed.adapterVersion === "string" || parsed.adapterVersion === null) ||
      (schemaVersion === 2 && !(typeof parsed.declaredEnvironment === "string" || parsed.declaredEnvironment === null))) return null;
    return { ...parsed, schemaVersion } as ProfileContext;
  } catch {
    return null;
  }
}

function projectEnvironment(config: ProfileConfig): { value: string | null; source: string | null } {
  if (typeof config.environment === "string" && config.environment.length > 0) {
    return { value: config.environment, source: "project" };
  }
  return { value: "node", source: "default" };
}

function relativeModuleId(root: string, moduleId: string): { absolute: string; relative: string } | null {
  const filename = moduleId.split("?", 1)[0];
  if (!filename || filename.startsWith("\0") || filename.startsWith("file:")) return null;
  const absolute = path.resolve(filename);
  const relative = path.relative(root, absolute).split(path.sep).join("/");
  if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) return null;
  return { absolute, relative };
}

interface WorkerEnvironmentObservations {
  byProjectAndModule: Map<string, Set<string>>;
  byModule: Map<string, Set<string>>;
}

function addEnvironment(map: Map<string, Set<string>>, key: string, environment: string): void {
  const values = map.get(key) ?? new Set<string>();
  values.add(environment);
  map.set(key, values);
}

function workerModuleEnvironments(root: string): WorkerEnvironmentObservations {
  const file = process.env.MONOATLAS_VITEST_ENVIRONMENT_OBSERVATION;
  const observations: WorkerEnvironmentObservations = { byProjectAndModule: new Map(), byModule: new Map() };
  if (!file) return observations;
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean)) {
      const observation = JSON.parse(line) as { moduleId?: unknown; environment?: unknown; projectId?: unknown };
      if (typeof observation.moduleId !== "string" || typeof observation.environment !== "string" || !observation.environment) continue;
      const resolved = relativeModuleId(root, observation.moduleId);
      if (!resolved) continue;
      addEnvironment(observations.byModule, resolved.absolute, observation.environment);
      if (typeof observation.projectId === "string" && observation.projectId.length > 0) {
        addEnvironment(observations.byProjectAndModule, `${observation.projectId}\0${resolved.absolute}`, observation.environment);
      }
    }
  } catch { /* Missing worker receipts are reported as unavailable module observations. */ }
  return observations;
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
      } else this.projects.set(key, { name, config, modules: new Map(), projectEnvironment: projectEnvironment(config), unavailableModules: new Set() });
    }
    if (this.projects.size === 0) {
      const config = vitest.config;
      this.projects.set("<default>", { name: null, config, modules: new Map(), projectEnvironment: projectEnvironment(config), unavailableModules: new Set() });
    }
  }

  onTestModuleStart(testModule: ProfileTestModule): void {
    if (!this.profileContext) return;
    const project = this.projectFor(testModule);
    if (!project) return;
    this.activeProjectKeys.add(project.name ?? "<default>");
    const resolved = relativeModuleId(this.profileContext.root, testModule.moduleId);
    if (!resolved) {
      project.unavailableModules.add(testModule.moduleId);
      this.limitations.push("Vitest module environment was unavailable because the test module path was virtual or outside the repository root.");
      return;
    }
    project.modules.set(testModule.moduleId, { startedAtMs: Date.now(), endedAtMs: 0, environment: null });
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
    const observedEnvironments = this.profileContext.schemaVersion === 2
      ? workerModuleEnvironments(this.profileContext.root) : { byProjectAndModule: new Map<string, Set<string>>(), byModule: new Map<string, Set<string>>() };
    for (const testModule of _testModules) {
      const project = this.projectFor(testModule);
      if (!project) continue;
      this.activeProjectKeys.add(project.name ?? "<default>");
      const resolved = relativeModuleId(this.profileContext.root, testModule.moduleId);
      if (!resolved) {
        project.unavailableModules.add(testModule.moduleId);
        this.limitations.push("Vitest module environment was unavailable because the test module path was virtual or outside the repository root.");
        continue;
      }
      const projectId = project.name;
      const values = (projectId ? observedEnvironments.byProjectAndModule.get(`${projectId}\0${resolved.absolute}`) : undefined)
        ?? observedEnvironments.byModule.get(resolved.absolute);
      const environment = values?.size === 1 ? [...values][0] : null;
      const module = project.modules.get(testModule.moduleId) ?? { startedAtMs: 0, endedAtMs: 0, environment: null };
      module.environment = environment;
      project.modules.set(testModule.moduleId, module);
      if (this.profileContext.schemaVersion === 2 && environment === null) {
        this.limitations.push(values?.size ? `Vitest reported conflicting runtime environments for ${resolved.relative}.` : `Vitest worker did not report the runtime environment for ${resolved.relative}.`);
      }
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
        if (timing.startedAtMs === 0 || timing.endedAtMs < timing.startedAtMs) return [];
        const resolved = relativeModuleId(this.profileContext!.root, moduleId);
        if (!resolved) {
          this.limitations.push("Vitest module timing was omitted because its path is outside the repository root.");
          return [];
        }
        return [{ moduleId: resolved.relative, startedAtMs: timing.startedAtMs, endedAtMs: timing.endedAtMs }];
      });
      const moduleEnvironments = [...project.modules].flatMap(([moduleId, timing]) => {
        const resolved = relativeModuleId(this.profileContext!.root, moduleId);
        return resolved ? [{ moduleId: resolved.relative, environment: timing.environment }] : [];
      });
      const knownEnvironments = moduleEnvironments.filter(({ environment }) => environment !== null).length;
      const observation = knownEnvironments === 0 ? "unavailable"
        : knownEnvironments < moduleEnvironments.length || project.unavailableModules.size > 0 ? "partial" : "complete";
      return {
        schemaVersion: this.profileContext!.schemaVersion,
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
        ...(this.profileContext!.schemaVersion === 2 ? { environment: {
          declared: this.profileContext!.declaredEnvironment ?? null,
          project: project.identityCollision ? { value: null, source: null } : project.projectEnvironment,
          observation,
          modules: moduleEnvironments,
        } } : {}),
        ...(this.limitations.length ? { limitations: [...new Set(this.limitations)] } : {}),
      };
    });
    fs.writeFileSync(process.env.MONOATLAS_VITEST_PROFILE_REPORT, `${JSON.stringify({ schemaVersion: this.profileContext.schemaVersion, records })}\n`);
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
