import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import type { Config, Diagnostic, PlanOptions, Scope, TestPlan } from "#src/features/analysis/application/ports/out/types/client-testing-port.js";
import { CLIENT_TEST_LAYOUT_RULE_ID, CLIENT_TEST_MIRROR_RULE_ID, CLIENT_TEST_FILES_RULE_ID, CLIENT_TEST_SYMLINK_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { declaredRanges, dependencyFindings, missingManifest } from "#src/features/analysis/infrastructure/checks/dependency-findings.js";
import { parseJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

type Control = ReturnType<typeof getRuleControl>;
interface CheckInput { root: string; file: string; rules: object; ignores: readonly string[] }
interface DiagnosticInput extends CheckInput {
  ruleId: string; control: Control; message: string; evidence: Record<string, unknown>;
}
interface VersionInput extends CheckInput {
  manifestDirectory: string;
  manifest: Record<string, unknown>;
  dependencies: Record<string, string>;
  controls: Record<string, Control>;
  diagnostics: Diagnostic[];
  observed: Set<string>;
  owner: string;
}

const TEST_DEPENDENCY_RULE_IDS = ["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-014"];
const RULE_IDS = [CLIENT_TEST_LAYOUT_RULE_ID, CLIENT_TEST_MIRROR_RULE_ID, CLIENT_TEST_FILES_RULE_ID, CLIENT_TEST_SYMLINK_RULE_ID, ...TEST_DEPENDENCY_RULE_IDS];

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/i;

function importsPackage(root: string, file: string, packageName: string) {
  const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const source = fs.readFileSync(path.resolve(root, file), "utf8");
  return new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*(?:\\(\\s*)?|\\brequire\\s*\\(\\s*)[\"']${escaped}(?:/[^\"']*)?[\"']`).test(source);
}

function relativePath(root: string, absolute: string) {
  return path.relative(root, absolute).split(path.sep).join("/") || ".";
}

function inspectToolingPath(root: string, file: string, reportLink: (file: string) => void) {
  const relative = path.relative(root, path.resolve(root, file));
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) {
    throw new TypeError(`Testing plan path "${file}" is outside the repository.`);
  }
  let absolute = root;
  for (const segment of relative.split(path.sep)) {
    absolute = path.join(absolute, segment);
    try {
      const entry = fs.lstatSync(absolute);
      if (entry.isSymbolicLink()) {
        reportLink(relativePath(root, absolute));
        return "symlink";
      }
      if (!entry.isDirectory()) return absolute === path.resolve(root, file) && entry.isFile() ? "file" : "missing";
    } catch (error) {
      if (!missingManifest(error, true)) throw error;
      return "missing";
    }
  }
  return "directory";
}

function walkScope(root: string, scope: string, ignores: readonly string[], reportSymlink: (file: string) => void, observed: Set<string>, directories = new Set<string>()) {
  const absolute = path.resolve(root, scope);
  const segments = path.relative(root, absolute).split(path.sep).filter(Boolean);
  let current = root;
  for (const segment of segments) {
    current = path.join(current, segment);
    const relative = relativePath(root, current);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (missingManifest(error)) return [];
      throw error;
    }
    observed.add(relative);
    if (stat.isSymbolicLink()) {
      reportSymlink(relative);
      return [];
    }
    if (!stat.isDirectory()) return [];
    directories.add(relative);
  }

  const entries: string[] = [];
  const visit = (directory: string) => {
    const relative = relativePath(root, directory);
    if (isIgnoredPath(relative, ignores)) return;
    observed.add(relative);
    directories.add(relative);
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const child = path.join(directory, item.name);
      const childRelative = relativePath(root, child);
      if (isIgnoredPath(childRelative, ignores)) continue;
      if (item.isSymbolicLink()) {
        observed.add(childRelative);
        reportSymlink(childRelative);
      } else if (item.isDirectory()) {
        visit(child);
      } else if (item.isFile()) {
        observed.add(childRelative);
        entries.push(childRelative);
      }
    }
  };
  visit(absolute);
  return entries;
}

function diagnostic({ ruleId, control, root, rules, ignores, file, message, evidence }: DiagnosticInput) {
  if (isIgnoredPath(file, ignores) || !isRuleEnabled(rules, ruleId, file, { root })) return null;
  return createDiagnostic({
    ruleId,
    capability: TEST_DEPENDENCY_RULE_IDS.includes(ruleId) && ruleId !== "DEPS-014" ? "project.dependencies.required-packages" : ruleId.startsWith("DEPS-") ? "project.dependencies.testing" : ruleId === CLIENT_TEST_SYMLINK_RULE_ID ? "repository.structure.reference" : "tests.client.layout",
    provider: { id: "monoatlas", rule: ruleId === CLIENT_TEST_LAYOUT_RULE_ID || ruleId === CLIENT_TEST_MIRROR_RULE_ID ? "client-test-layout" : ruleId === CLIENT_TEST_FILES_RULE_ID ? "client-test-required-files" : ruleId === CLIENT_TEST_SYMLINK_RULE_ID ? "repository-symlink" : "client-test-tooling", version: "2" },
    severity: control.severity ?? "error",
    certainty: "deterministic",
    location: { file },
    message,
    evidence,
    fix: { available: false, automatic: false },
  });
}

function reportVersionProblems({ root, manifestDirectory, manifest, dependencies, file, controls, rules, ignores, diagnostics, observed, owner }: VersionInput) {
  const installedPackages: Record<string, { path: string; version: string | null }> = {};
  for (const [name, requested] of Object.entries(dependencies)) {
    const declarations = declaredRanges(manifest, ["devDependencies", "dependencies"], name);
    let installed = null;
    let current = path.resolve(manifestDirectory);
    while (true) {
      const candidate = path.join(current, "node_modules", ...name.split("/"), "package.json");
      try {
        const parsed = parseJsonObject(fs.readFileSync(candidate, "utf8"));
        installed = { path: relativePath(root, candidate), version: typeof parsed.version === "string" ? parsed.version : null };
        installedPackages[name] = installed;
        observed?.add(installed.path);
        break;
      } catch (error) {
        if (!missingManifest(error, true)) throw error;
      }
      const parent = path.dirname(current);
      if (current === root || parent === current) break;
      current = parent;
    }
    const requiredMajor = semver.major(requested);
    const problems = dependencyFindings(TEST_DEPENDENCY_RULE_IDS.slice(0, 5));
    if (declarations.length === 0) problems["DEPS-008"].push({ kind: "missing-declaration", reason: `package.json does not declare ${name}` });
    for (const { field, range } of declarations) {
      if (semver.validRange(range) === null || !semver.subset(range, `>=${requiredMajor}.0.0 <${requiredMajor + 1}.0.0`)) {
        problems["DEPS-010"].push({ kind: "unsupported-declaration-range", field, range, reason: `${field} declares ${JSON.stringify(range)}, outside supported v${requiredMajor}` });
      }
    }
    if (!installed) problems["DEPS-012"].push({ kind: "not-installed", reason: `no installed ${name} package could be resolved` });
    else if (!installed.version || !semver.valid(installed.version)) problems["DEPS-012"].push({ kind: "invalid-installed-version", version: installed.version, reason: `${installed.path} has no valid installed version` });
    else {
      const version = installed.version;
      const parsed = new semver.SemVer(version);
      if (parsed.major !== requiredMajor || parsed.prerelease.length > 0) {
        problems["DEPS-009"].push({ kind: parsed.prerelease.length ? "prerelease-installed-version" : "unsupported-installed-major", version: installed.version,
          reason: `${installed.path} has version ${JSON.stringify(installed.version)}; expected a stable v${requiredMajor} release` });
      }
      if (declarations.some(({ range }) => semver.validRange(range) !== null && !semver.satisfies(version, range))) {
        problems["DEPS-011"].push({ kind: "installed-outside-declared-range", version: installed.version, reason: `${installed.path} is outside its declared dependency range` });
      }
    }
    for (const [ruleId, findings] of Object.entries(problems)) {
      if (!findings.length) continue;
      const finding = diagnostic({ ruleId, control: controls[ruleId], root, rules, ignores, file,
        message: `The test plan for "${owner}" requires ${name}, but ${findings.map(({ reason }) => reason).join("; ")}. Resolve the package declaration or installation for the supported v${requiredMajor} test toolchain.`,
        evidence: { package: name, requiredMajor, declarations, installed, findings, kind: findings[0].kind },
      });
      if (finding) diagnostics.push(finding);
    }
  }
  return installedPackages;
}

function inspectPlanTooling({ absoluteRoot, plan, kind, controls, rules, ignores, toolingFiles, enabled, diagnostics, observed, symlink, options }: {
  absoluteRoot: string;
  plan: TestPlan;
  kind: string;
  controls: Record<string, ReturnType<typeof getRuleControl>>;
  rules: NonNullable<Config["rules"]>;
  ignores: readonly string[];
  toolingFiles: string[];
  enabled: Record<string, boolean>;
  diagnostics: Diagnostic[];
  observed: { layout: Set<string>; tooling: Set<string> };
  symlink: (name: Scope) => (file: string) => void;
  options: PlanOptions;
}): void {
  const toolingEnabled = enabled[CLIENT_TEST_FILES_RULE_ID] || TEST_DEPENDENCY_RULE_IDS.some((ruleId) => enabled[ruleId]) || enabled[CLIENT_TEST_SYMLINK_RULE_ID];
  if (!toolingEnabled) return;
      const manifestPath = path.resolve(absoluteRoot, plan.manifest);
      const setup = plan.setupFile;
      const manifestRelative = relativePath(absoluteRoot, manifestPath);
      const dependencyPlan = { ...plan.dependencies };
      if (dependencyPlan["@testing-library/user-event"] && !toolingFiles.some((candidate) => TEST_FILE.test(candidate) &&
          importsPackage(absoluteRoot, candidate, "@testing-library/user-event"))) {
        delete dependencyPlan["@testing-library/user-event"];
      }
      const dependencies: TestPlan["dependencies"] = Object.keys(dependencyPlan).length && !isIgnoredPath(manifestRelative, ignores) &&
        inspectToolingPath(absoluteRoot, manifestRelative, symlink("tooling")) !== "symlink" ? dependencyPlan : {};
      let manifest: Record<string, unknown> = {};
      if (Object.keys(dependencies).length) {
        try {
          observed.tooling.add(manifestRelative);
          manifest = parseJsonObject(fs.readFileSync(manifestPath, "utf8"));
        } catch (error) {
          if (!missingManifest(error)) throw new Error(`Invalid package manifest at "${manifestRelative}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
      }
      const requiredFiles = [
        ...(plan.configFile ? [[plan.configFile, "Vitest configuration"]] : []),
        ...(setup ? [[setup, "test setup file"]] : []),
        ...(plan.requiredFiles ?? []).map((file) => [file, "Declared test plan file"]),
      ];
      for (const [file, description] of enabled[CLIENT_TEST_FILES_RULE_ID] || enabled[CLIENT_TEST_SYMLINK_RULE_ID] ? requiredFiles : []) {
        if (isIgnoredPath(file, ignores)) continue;
        const kind = inspectToolingPath(absoluteRoot, file, symlink("tooling"));
        if (kind === "symlink") continue;
        observed.tooling.add(file);
        if (kind !== "file" && enabled[CLIENT_TEST_FILES_RULE_ID]) {
          const finding = diagnostic({
            ruleId: CLIENT_TEST_FILES_RULE_ID, control: controls[CLIENT_TEST_FILES_RULE_ID], root: absoluteRoot, rules, ignores, file,
            message: `${description} "${file}" is missing or is not a regular file. Create it at the declared path before running the tests.`,
            evidence: { path: file, kind: "missing-required-file" },
          });
          if (finding) diagnostics.push(finding);
        }
      }
      const installed = reportVersionProblems({ root: absoluteRoot, manifestDirectory: path.dirname(manifestPath), manifest, dependencies,
        file: manifestRelative, controls, rules, ignores, diagnostics,
        observed: observed.tooling, owner: kind });
      if (dependencies.vitest && dependencies["@vitest/coverage-v8"] && installed.vitest?.version && installed["@vitest/coverage-v8"]?.version &&
          semver.valid(installed.vitest.version) && semver.valid(installed["@vitest/coverage-v8"].version)) {
        options.onInstalledPair?.();
        if (!semver.eq(installed.vitest.version, installed["@vitest/coverage-v8"].version)) {
          const finding = diagnostic({
            ruleId: "DEPS-014", control: controls["DEPS-014"], root: absoluteRoot, rules, ignores, file: manifestRelative,
            message: `The test plan for "${kind}" resolves Vitest ${installed.vitest.version} and @vitest/coverage-v8 ${installed["@vitest/coverage-v8"].version}. Keep the installed Vitest and coverage provider on the same exact version so coverage uses the matching runtime.`,
            evidence: { kind: "incompatible-installed-pair", vitest: installed.vitest, coverage: installed["@vitest/coverage-v8"] },
          });
          if (finding) diagnostics.push(finding);
        }
      }
 }

export function inspectTestingPlan(config: Config, options: PlanOptions): Diagnostic[] {
  const { onEvidence } = options;
  const { root = process.cwd(), ignores = [], rules = {} } = config;
  const absoluteRoot = path.resolve(root);
  const plan = options.plan;
  const kind = options.kind ?? "application";
  const controls = Object.fromEntries(RULE_IDS.map((ruleId) => [ruleId, getRuleControl(rules, ruleId)]));
  for (const [ruleId, control] of Object.entries(controls)) {
    if (Object.keys(control.options).length) throw new TypeError(`rules.${ruleId}.options does not accept options`);
  }
  const declaration = config.testingSystem ?? config.model?.testingSystem;
  const testingSystemOwnsLayout = declaration?.owners?.some((owner) => owner.testRoot === plan.root) ?? false;
  const enabled = Object.fromEntries(RULE_IDS.map((ruleId) => [ruleId, controls[ruleId].enabled]));
  if (testingSystemOwnsLayout || plan.checkLayout === false) {
    enabled[CLIENT_TEST_LAYOUT_RULE_ID] = false;
    enabled[CLIENT_TEST_MIRROR_RULE_ID] = false;
  }
  if (plan.checkMirror === false) enabled[CLIENT_TEST_MIRROR_RULE_ID] = false;
  if (RULE_IDS.every((ruleId) => !enabled[ruleId])) return [];
  const layoutScanEnabled = plan.checkLayout !== false && (enabled[CLIENT_TEST_LAYOUT_RULE_ID] || enabled[CLIENT_TEST_MIRROR_RULE_ID] || enabled[CLIENT_TEST_SYMLINK_RULE_ID]);
  const toolingEnabled = enabled[CLIENT_TEST_FILES_RULE_ID] || TEST_DEPENDENCY_RULE_IDS.some((ruleId) => enabled[ruleId]) || enabled[CLIENT_TEST_SYMLINK_RULE_ID];

  const diagnostics: Diagnostic[] = [];
  const observed = { layout: new Set<string>(), tooling: new Set<string>() };
  const emit = (name: Scope) => onEvidence?.(name, {
    paths: [...observed[name]].sort(),
    coverage: observed[name].size ? "observed" : "unknown",
  });
  const links = new Set<string>();
  const symlink = (name: Scope) => (file: string) => {
    observed[name].add(file);
    if (links.has(file)) return;
    links.add(file);
    const finding = diagnostic({
      ruleId: CLIENT_TEST_SYMLINK_RULE_ID, control: controls[CLIENT_TEST_SYMLINK_RULE_ID], root: absoluteRoot, rules, ignores, file,
      message: `Path "${file}" is a symbolic link. MonoAtlas checks the entry itself and does not follow links; replace it with a real file or directory inside this repository.`,
      evidence: { path: file, kind: "symbolic-link" },
    });
    if (finding) diagnostics.push(finding);
  };

  let sourceFiles: string[] = [];
  let clientFiles: string[] = [];
  const sourceDirectories = new Set<string>();
  if (layoutScanEnabled) {
    sourceFiles = walkScope(absoluteRoot, plan.source, ignores, symlink("layout"), observed.layout, sourceDirectories);
    clientFiles = walkScope(absoluteRoot, plan.root, ignores, symlink("layout"), observed.layout);
  }
  const toolingFiles = layoutScanEnabled ? clientFiles : toolingEnabled
    ? walkScope(absoluteRoot, plan.root, ignores, symlink("tooling"), observed.tooling)
    : [];
  if (layoutScanEnabled && toolingEnabled) {
    for (const file of toolingFiles) if (TEST_FILE.test(file)) observed.tooling.add(file);
  }

  for (const file of sourceFiles) {
    if (!SOURCE_FILE.test(file)) continue;
    let directory = path.posix.dirname(file);
    while (directory === plan.source || directory.startsWith(`${plan.source}/`)) {
      sourceDirectories.add(directory);
      if (directory === plan.source) break;
      directory = path.posix.dirname(directory);
    }
  }
  const sourceTests = sourceFiles.filter((file) => TEST_FILE.test(file));
  for (const file of enabled[CLIENT_TEST_LAYOUT_RULE_ID] ? sourceTests : []) {
    const relativeSource = path.posix.relative(plan.source, file);
    const destination = `${plan.mirrorRoot ?? `${plan.root}/src`}/${relativeSource}`;
    const finding = diagnostic({
      ruleId: CLIENT_TEST_LAYOUT_RULE_ID,
      control: controls[CLIENT_TEST_LAYOUT_RULE_ID],
      root: absoluteRoot,
      rules,
      ignores,
      file,
      message: `Test file "${file}" is inside ${kind} source. Move it to "${destination}" so production source and test responsibilities stay separate.`,
      evidence: { path: file, destination, kind: "colocated-test" },
    });
    if (finding) diagnostics.push(finding);
  }

  const setup = plan.setupFile;
  const support = `${plan.supportRoot}/`;
  const reserved = new Set(["integration", "e2e", "fixtures", "support"]);
  const mirrorRoot = plan.mirrorRoot ?? `${plan.root}/src`;
  for (const file of enabled[CLIENT_TEST_MIRROR_RULE_ID] ? clientFiles.filter((candidate) => TEST_FILE.test(candidate) &&
    !candidate.startsWith(support) && candidate !== setup && !candidate.split("/").includes("fixtures") &&
    !reserved.has(candidate.slice(plan.root.length + 1).split("/")[0])) : []) {
    const parent = path.posix.dirname(file);
    const mirroredRelative = path.posix.relative(mirrorRoot, parent);
    const mirroredParent = parent === mirrorRoot || parent.startsWith(`${mirrorRoot}/`)
      ? mirroredRelative && mirroredRelative !== "." ? `${plan.source}/${mirroredRelative}` : plan.source
      : null;
    if (mirroredParent === null || !sourceDirectories.has(mirroredParent)) {
      const expected = mirroredParent === null ? mirrorRoot : `${mirrorRoot}/${path.posix.relative(plan.source, mirroredParent)}`;
      const finding = diagnostic({
        ruleId: CLIENT_TEST_MIRROR_RULE_ID,
        control: controls[CLIENT_TEST_MIRROR_RULE_ID],
        root: absoluteRoot,
        rules,
        ignores,
        file,
        message: `Test file "${file}" is not under the mirror of an existing ${kind} source responsibility. Place it beneath "${expected}" or under a reserved scenario, fixture, or support directory.`,
        evidence: { path: file, parent, expected, kind: "orphan-test-directory" },
      });
      if (finding) diagnostics.push(finding);
    }
  }
  // E2E files are kept in their dedicated subtree; they are not mirrored with component sources.

  inspectPlanTooling({ absoluteRoot, plan, kind, controls, rules, ignores, toolingFiles, enabled, diagnostics, observed, symlink, options });

  if (layoutScanEnabled) emit("layout");
  if (toolingEnabled) emit("tooling");
  return diagnostics;
}
