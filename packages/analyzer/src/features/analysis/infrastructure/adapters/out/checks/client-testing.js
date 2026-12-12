import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import { resolveClientTesting, resolvePackageTesting, clientTestingCatalog } from "#src/features/architecture/domain/client-testing.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { isRuleEnabled } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

export const CLIENT_TEST_LAYOUT_RULE_ID = "TEST-005";
export const CLIENT_TEST_MIRROR_RULE_ID = "TEST-008";
export const CLIENT_TEST_FILES_RULE_ID = "TEST-007";
export const CLIENT_TEST_SYMLINK_RULE_ID = "STRUCTURE-003";
const TEST_DEPENDENCY_RULE_IDS = ["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-014"];
const RULE_IDS = [CLIENT_TEST_LAYOUT_RULE_ID, CLIENT_TEST_MIRROR_RULE_ID, CLIENT_TEST_FILES_RULE_ID, CLIENT_TEST_SYMLINK_RULE_ID, ...TEST_DEPENDENCY_RULE_IDS];

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/i;

function relativePath(root, absolute) {
  return path.relative(root, absolute).split(path.sep).join("/") || ".";
}

function walkScope(root, scope, ignores, reportSymlink, observed, directories = new Set()) {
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
      if (error?.code === "ENOENT") return [];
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

  const entries = [];
  const visit = (directory) => {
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

function diagnostic({ ruleId, control, root, rules, ignores, file, message, evidence }) {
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

function reportVersionProblems({ root, manifestDirectory, manifest, dependencies, file, controls, rules, ignores, diagnostics, observed, owner }) {
  const installedPackages = {};
  for (const [name, requested] of Object.entries(dependencies)) {
    const declarations = ["devDependencies", "dependencies", "optionalDependencies"]
      .filter((field) => typeof manifest[field]?.[name] === "string")
      .map((field) => ({ field, range: manifest[field][name] }));
    let installed = null;
    let current = path.resolve(manifestDirectory);
    while (true) {
      const candidate = path.join(current, "node_modules", ...name.split("/"), "package.json");
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
        installed = { path: relativePath(root, candidate), version: parsed.version ?? null };
        installedPackages[name] = installed;
        observed?.add(installed.path);
        break;
      } catch (error) {
        if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    const requiredMajor = semver.parse(requested)?.major;
    const problems = new Map(TEST_DEPENDENCY_RULE_IDS.slice(0, 5).map((ruleId) => [ruleId, []]));
    if (declarations.length === 0) problems.get("DEPS-008").push({ kind: "missing-declaration", reason: `package.json does not declare ${name}` });
    for (const { field, range } of declarations) {
      if (semver.validRange(range) === null || !semver.subset(range, `>=${requiredMajor}.0.0 <${requiredMajor + 1}.0.0`)) {
        problems.get("DEPS-010").push({ kind: "unsupported-declaration-range", field, range, reason: `${field} declares ${JSON.stringify(range)}, outside supported v${requiredMajor}` });
      }
    }
    if (!installed) problems.get("DEPS-012").push({ kind: "not-installed", reason: `no installed ${name} package could be resolved` });
    else if (!semver.valid(installed.version)) problems.get("DEPS-012").push({ kind: "invalid-installed-version", version: installed.version, reason: `${installed.path} has no valid installed version` });
    else {
      const parsed = semver.parse(installed.version);
      if (parsed.major !== requiredMajor || parsed.prerelease.length > 0) {
        problems.get("DEPS-009").push({ kind: parsed.prerelease.length ? "prerelease-installed-version" : "unsupported-installed-major", version: installed.version,
          reason: `${installed.path} has version ${JSON.stringify(installed.version)}; expected a stable v${requiredMajor} release` });
      }
      if (declarations.some(({ range }) => semver.validRange(range) !== null && !semver.satisfies(installed.version, range))) {
        problems.get("DEPS-011").push({ kind: "installed-outside-declared-range", version: installed.version, reason: `${installed.path} is outside its declared dependency range` });
      }
    }
    for (const [ruleId, findings] of problems) {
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

/** Check repository-owned client tests and their declared tooling without executing project code. */
export function checkClientTesting(config = {}, options = {}) {
  const { onEvidence } = options;
  const { root = process.cwd(), paths = {}, testing = {}, ignores = [], rules = {} } = config;
  if (!options.internal) {
    const plans = [];
    if (Object.hasOwn(testing, "client")) plans.push({ plan: resolveClientTesting({ source: paths.source, features: paths.features ?? null, tests: paths.tests }, testing.client), kind: "client application" });
    for (const entry of testing.packages ?? []) plans.push({ plan: resolvePackageTesting(paths, entry), kind: entry.path });
    if (!plans.length) return [];
    const evidence = { layout: new Set(), tooling: new Set() };
    const diagnostics = plans.flatMap(({ plan, kind }) => checkClientTesting(config, {
      internal: true, plan, kind,
      onEvidence: (name, detail) => detail.paths.forEach((item) => evidence[name].add(item)),
    }));
    for (const name of ["layout", "tooling"]) {
      if (!evidence[name].size) continue;
      const observedPaths = [...evidence[name]].sort();
      onEvidence?.(name, { paths: observedPaths, coverage: "observed" });
    }
    return diagnostics;
  }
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
  if (testingSystemOwnsLayout) {
    enabled[CLIENT_TEST_LAYOUT_RULE_ID] = false;
    enabled[CLIENT_TEST_MIRROR_RULE_ID] = false;
  }
  if (RULE_IDS.every((ruleId) => !enabled[ruleId])) return [];
  const layoutScanEnabled = enabled[CLIENT_TEST_LAYOUT_RULE_ID] || enabled[CLIENT_TEST_MIRROR_RULE_ID] || enabled[CLIENT_TEST_SYMLINK_RULE_ID];
  const toolingEnabled = enabled[CLIENT_TEST_FILES_RULE_ID] || TEST_DEPENDENCY_RULE_IDS.some((ruleId) => enabled[ruleId]) || enabled[CLIENT_TEST_SYMLINK_RULE_ID];

  const diagnostics = [];
  const observed = { layout: new Set(), tooling: new Set() };
  const emit = (name) => onEvidence?.(name, {
    paths: [...observed[name]].sort(),
    coverage: observed[name].size ? "observed" : "unknown",
  });
  const symlink = (name) => (file) => {
    observed[name].add(file);
    const finding = diagnostic({
      ruleId: CLIENT_TEST_SYMLINK_RULE_ID, control: controls[CLIENT_TEST_SYMLINK_RULE_ID], root: absoluteRoot, rules, ignores, file,
      message: `Path "${file}" is a symbolic link. MonoAtlas checks the entry itself and does not follow links; replace it with a real file or directory inside this repository.`,
      evidence: { path: file, kind: "symbolic-link" },
    });
    if (finding) diagnostics.push(finding);
  };

  let sourceFiles = [];
  let clientFiles = [];
  const sourceDirectories = new Set();
  if (layoutScanEnabled) {
    sourceFiles = walkScope(absoluteRoot, plan.source, ignores, symlink("layout"), observed.layout, sourceDirectories);
    clientFiles = walkScope(absoluteRoot, plan.root, ignores, symlink("layout"), observed.layout);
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
    if (!sourceDirectories.has(mirroredParent)) {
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

  if (toolingEnabled) {
    const manifestPath = kind !== "application" && plan.manifest ? path.resolve(absoluteRoot, plan.manifest) : (() => {
      let directory = path.dirname(path.resolve(absoluteRoot, plan.source));
      while (true) {
        const candidate = path.join(directory, "package.json");
        try {
          const stat = fs.lstatSync(candidate);
          if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`Package manifest path "${relativePath(absoluteRoot, candidate)}" must be a regular file.`);
          return candidate;
        } catch (error) {
          if (error?.code !== "ENOENT") throw error;
        }
        if (directory === absoluteRoot || !directory.startsWith(`${absoluteRoot}${path.sep}`)) return path.join(absoluteRoot, "package.json");
        directory = path.dirname(directory);
      }
    })();
    const manifestRelative = relativePath(absoluteRoot, manifestPath);
    observed.tooling.add(manifestRelative);
    let manifest = {};
    try {
      const stat = fs.lstatSync(manifestPath);
      if (stat.isSymbolicLink()) symlink("tooling")(manifestRelative);
      else {
        if (!stat.isFile()) throw new TypeError("expected a regular file");
        manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new TypeError("expected a JSON object");
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw new Error(`Invalid package manifest at "${manifestRelative}": ${error.message}`, { cause: error });
    }
    const configFile = plan.configFile ?? "vitest.config.js";
    const requiredFiles = [[configFile, "Vitest configuration"], ...(setup ? [[setup, "test setup file"]] : [])];
    for (const [file, description] of enabled[CLIENT_TEST_FILES_RULE_ID] || enabled[CLIENT_TEST_SYMLINK_RULE_ID] ? requiredFiles : []) {
      observed.tooling.add(file);
      let exists = false;
      let symbolicLink = false;
      try {
        const stat = fs.lstatSync(path.resolve(absoluteRoot, file));
        if (stat.isSymbolicLink()) { symbolicLink = true; symlink("tooling")(file); }
        else exists = stat.isFile();
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      if (!exists && !symbolicLink && enabled[CLIENT_TEST_FILES_RULE_ID]) {
        const finding = diagnostic({
          ruleId: CLIENT_TEST_FILES_RULE_ID, control: controls[CLIENT_TEST_FILES_RULE_ID], root: absoluteRoot, rules, ignores, file,
          message: `${description} "${file}" is missing. Add the native client testing setup before relying on client test results.`,
          evidence: { path: file, kind: "missing-required-file" },
        });
        if (finding) diagnostics.push(finding);
      }
    }
    const dependencies = plan.dependencies ?? { vitest: clientTestingCatalog.devDependencies.vitest };
    const installed = reportVersionProblems({ root: absoluteRoot, manifestDirectory: path.dirname(manifestPath), manifest, dependencies,
      file: manifestRelative, controls, rules, ignores, diagnostics,
      observed: observed.tooling, owner: kind });
    if (dependencies.vitest && dependencies["@vitest/coverage-v8"] && installed.vitest?.version && installed["@vitest/coverage-v8"]?.version &&
        semver.valid(installed.vitest.version) && semver.valid(installed["@vitest/coverage-v8"].version) &&
        !semver.eq(installed.vitest.version, installed["@vitest/coverage-v8"].version)) {
      const finding = diagnostic({
        ruleId: "DEPS-014", control: controls["DEPS-014"], root: absoluteRoot, rules, ignores, file: manifestRelative,
        message: `The test plan for "${kind}" resolves Vitest ${installed.vitest.version} and @vitest/coverage-v8 ${installed["@vitest/coverage-v8"].version}. Keep the installed Vitest and coverage provider on the same exact version so coverage uses the matching runtime.`,
        evidence: { kind: "incompatible-installed-pair", vitest: installed.vitest, coverage: installed["@vitest/coverage-v8"] },
      });
      if (finding) diagnostics.push(finding);
    }
  }

  if (layoutScanEnabled) emit("layout");
  if (toolingEnabled) emit("tooling");
  return diagnostics;
}
