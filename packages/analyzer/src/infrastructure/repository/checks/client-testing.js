import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import { resolveClientTesting, resolvePackageTesting, clientTestingCatalog } from "#src/domain/architecture/client-testing.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";

export const CLIENT_TEST_LAYOUT_RULE_ID = "TEST-003";
export const CLIENT_TEST_TOOLING_RULE_ID = "TEST-004";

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
    capability: ruleId === CLIENT_TEST_LAYOUT_RULE_ID ? "tests.client.layout" : "tests.client.tooling",
    provider: { id: "repoatlas", rule: ruleId === CLIENT_TEST_LAYOUT_RULE_ID ? "client-test-layout" : "client-test-tooling", version: "1" },
    severity: control.severity ?? "error",
    certainty: "deterministic",
    location: { file },
    message,
    evidence,
    fix: { available: false, automatic: false },
  });
}

function reportVersionProblems({ root, manifestDirectory, manifest, dependencies, file, rule, control, rules, ignores, diagnostics, observed, owner }) {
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
    const problems = [];
    if (declarations.length === 0) problems.push(`package.json does not declare ${name}`);
    for (const { field, range } of declarations) {
      if (semver.validRange(range) === null || !semver.subset(range, `>=${requiredMajor}.0.0 <${requiredMajor + 1}.0.0`)) {
        problems.push(`${field} declares ${JSON.stringify(range)}, outside supported v${requiredMajor}`);
      }
    }
    if (!installed) problems.push(`no installed ${name} package could be resolved`);
    else if (!semver.valid(installed.version) || semver.parse(installed.version).major !== requiredMajor) {
      problems.push(`${installed.path} has version ${JSON.stringify(installed.version)}; expected v${requiredMajor}`);
    } else if (declarations.some(({ range }) => semver.validRange(range) !== null && !semver.satisfies(installed.version, range))) {
      problems.push(`${installed.path} is outside its declared dependency range`);
    }
    if (!problems.length) continue;
    const finding = diagnostic({
      ruleId: rule,
      control,
      root,
      rules,
      ignores,
      file,
      message: `The test plan for "${owner}" requires ${name}, but ${problems.join("; ")}. Add a supported v${requiredMajor} development dependency to "${file}" and install that package's dependencies.`,
      evidence: { package: name, requiredMajor, declarations, installed, problems },
    });
    if (finding) diagnostics.push(finding);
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
  const controls = {
    layout: getRuleControl(rules, CLIENT_TEST_LAYOUT_RULE_ID),
    tooling: getRuleControl(rules, CLIENT_TEST_TOOLING_RULE_ID),
  };
  for (const [name, id] of [["layout", CLIENT_TEST_LAYOUT_RULE_ID], ["tooling", CLIENT_TEST_TOOLING_RULE_ID]]) {
    if (Object.keys(controls[name].options).length) throw new TypeError(`rules.${id}.options does not accept options`);
  }
  const enabled = { layout: controls.layout.enabled, tooling: controls.tooling.enabled };
  if (!enabled.layout && !enabled.tooling) return [];

  const diagnostics = [];
  const observed = { layout: new Set(), tooling: new Set() };
  const emit = (name) => onEvidence?.(name, {
    paths: [...observed[name]].sort(),
    coverage: observed[name].size ? "observed" : "unknown",
  });
  const symlink = (rule, control, name) => (file) => {
    observed[name].add(file);
    const finding = diagnostic({
      ruleId: rule, control, root: absoluteRoot, rules, ignores, file,
      message: `Path "${file}" is a symbolic link. RepoAtlas does not follow links while checking tests; replace it with a real file or directory inside the repository.`,
      evidence: { path: file, kind: "symbolic-link" },
    });
    if (finding) diagnostics.push(finding);
  };

  let sourceFiles = [];
  let clientFiles = [];
  const sourceDirectories = new Set();
  if (enabled.layout) {
    sourceFiles = walkScope(absoluteRoot, plan.source, ignores, symlink(CLIENT_TEST_LAYOUT_RULE_ID, controls.layout, "layout"), observed.layout, sourceDirectories);
    clientFiles = walkScope(absoluteRoot, plan.root, ignores, symlink(CLIENT_TEST_LAYOUT_RULE_ID, controls.layout, "layout"), observed.layout);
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
  for (const file of sourceTests) {
    const relativeSource = path.posix.relative(plan.source, file);
    const destination = `${plan.root}/${relativeSource}`;
    const finding = diagnostic({
      ruleId: CLIENT_TEST_LAYOUT_RULE_ID,
      control: controls.layout,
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
  const e2e = `${plan.e2eRoot}/`;
  for (const file of clientFiles.filter((candidate) => TEST_FILE.test(candidate) && !candidate.startsWith(e2e))) {
    if (file === setup || file.startsWith(support)) continue;
    const parent = path.posix.dirname(file);
    const mirroredParent = parent === plan.root
      ? plan.source
      : parent.startsWith(`${plan.root}/`)
        ? `${plan.source}/${path.posix.relative(plan.root, parent)}`
        : parent;
    if (!sourceDirectories.has(mirroredParent)) {
      const expected = `${plan.root}/${path.posix.relative(plan.root, parent)}`;
      const finding = diagnostic({
        ruleId: CLIENT_TEST_LAYOUT_RULE_ID,
        control: controls.layout,
        root: absoluteRoot,
        rules,
        ignores,
        file,
        message: `Test file "${file}" is in an orphan test directory. Place it under the directory that mirrors its existing application source responsibility beneath "${plan.root}".`,
        evidence: { path: file, parent, expected, kind: "orphan-test-directory" },
      });
      if (finding) diagnostics.push(finding);
    }
  }
  // E2E files are kept in their dedicated subtree; they are not mirrored with component sources.

  if (enabled.tooling) {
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
      if (stat.isSymbolicLink()) symlink(CLIENT_TEST_TOOLING_RULE_ID, controls.tooling, "tooling")(manifestRelative);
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
    for (const [file, description] of requiredFiles) {
      observed.tooling.add(file);
      let exists = false;
      try {
        const stat = fs.lstatSync(path.resolve(absoluteRoot, file));
        if (stat.isSymbolicLink()) symlink(CLIENT_TEST_TOOLING_RULE_ID, controls.tooling, "tooling")(file);
        else exists = stat.isFile();
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      if (!exists) {
        const finding = diagnostic({
          ruleId: CLIENT_TEST_TOOLING_RULE_ID, control: controls.tooling, root: absoluteRoot, rules, ignores, file,
          message: `${description} "${file}" is missing. Add the native client testing setup before relying on client test results.`,
          evidence: { path: file, kind: "missing-required-file" },
        });
        if (finding) diagnostics.push(finding);
      }
    }
    const dependencies = plan.dependencies ?? { vitest: clientTestingCatalog.devDependencies.vitest };
    const installed = reportVersionProblems({ root: absoluteRoot, manifestDirectory: path.dirname(manifestPath), manifest, dependencies,
      file: manifestRelative, rule: CLIENT_TEST_TOOLING_RULE_ID, control: controls.tooling, rules, ignores, diagnostics,
      observed: observed.tooling, owner: kind });
    if (dependencies.vitest && dependencies["@vitest/coverage-v8"] && installed.vitest?.version && installed["@vitest/coverage-v8"]?.version &&
        semver.valid(installed.vitest.version) && semver.valid(installed["@vitest/coverage-v8"].version) &&
        !semver.eq(installed.vitest.version, installed["@vitest/coverage-v8"].version)) {
      const finding = diagnostic({
        ruleId: CLIENT_TEST_TOOLING_RULE_ID, control: controls.tooling, root: absoluteRoot, rules, ignores, file: manifestRelative,
        message: `The test plan for "${kind}" resolves Vitest ${installed.vitest.version} and @vitest/coverage-v8 ${installed["@vitest/coverage-v8"].version}. Keep the installed Vitest and coverage provider on the same exact version so coverage uses the matching runtime.`,
        evidence: { kind: "incompatible-installed-pair", vitest: installed.vitest, coverage: installed["@vitest/coverage-v8"] },
      });
      if (finding) diagnostics.push(finding);
    }
  }

  if (enabled.layout) emit("layout");
  if (enabled.tooling) emit("tooling");
  return diagnostics;
}
