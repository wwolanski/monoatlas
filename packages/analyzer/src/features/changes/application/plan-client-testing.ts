import {
  type ApplicationDeclaration, clientTestingCatalog, type ClientTestingPlan, resolveClientApplication,
  resolveClientTesting,
} from "#src/features/architecture/index.js";
import { isJsonObject, jsonObject } from "#src/features/changes/application/json-document.js";
import type {
  PathState, PlanningServices,
} from "#src/features/changes/application/planning-services.types.js";
import type { ChangeWork } from "#src/features/changes/domain/change-plan.types.js";

type Paths = { tests?: string | null; features?: string | null; source?: string };

const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);
const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;

/** Plan only absent test tooling files; existing project configuration is kept for explicit integration. */
export function planClientTesting({ root, config, proposed, comparison, work, operations }: {
  root: string; config: { paths: Paths }; proposed: { paths: Paths; applications: Record<string, ApplicationDeclaration> };
  comparison: { change: { kind: string; scope: { applicationId: string } }; observation: { entries: PathState[] }; clientTesting?: ClientTestingPlan & { mirrorRoot: string } };
  work: ChangeWork; operations: PlanningServices;
}): (ClientTestingPlan & { mirrorRoot: string }) | null {
  const { change, observation } = comparison;
  if (change.kind !== "configure-tests") return null;
  const applicationId = change.scope.applicationId;
  const application = resolveClientApplication(proposed.applications);
  if (application.id !== applicationId) throw new TypeError(`The configured test target "${applicationId}" is not the declared application "${application.id}".`);
  const selection = application.testing;
  if (!selection) throw new TypeError(`Application "${applicationId}" has no normalized client testing selection.`);
  const coverage = selection.coverage;
  const resolvedPlan = comparison.clientTesting ?? resolveClientTesting(proposed.paths, selection);
  const applicationRoot = application.root === "." ? "" : application.root;
  const viteConfigPath = [applicationRoot, "vite.config.js"].filter(Boolean).join("/");
  const vitestConfigPath = [applicationRoot, "vitest.config.js"].filter(Boolean).join("/");
  const manifestPath = [applicationRoot, "package.json"].filter(Boolean).join("/");
  const plan = { ...resolvedPlan, configFile: vitestConfigPath, manifest: manifestPath };
  const observed = new Map(observation.entries.map((entry) => [entry.path, entry]));
  const task = (code: string, message: string, fields: object = {}) => work.tasks.push({ code, message, automatic: false, application: applicationId, ...fields });
  const record = (file: string) => {
    const state = operations.observeChangePath(root, file);
    if (!observation.entries.some((entry) => entry.path === file)) observation.entries.push(state);
    return state;
  };
  const omittedDirectories = new Set(["node_modules", "dist", ".git"]);
  const scanTestRoot = (directory: string) => {
    const state = record(directory);
    if (state.kind !== "directory") return;
    for (const item of operations.listDirectory(root, directory).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = `${directory}/${item.name}`;
      if (item.isSymbolicLink()) { record(relative); continue; }
      if (item.isDirectory()) {
        if (!omittedDirectories.has(item.name)) scanTestRoot(relative);
      } else if (item.isFile() && testFile.test(relative)) record(relative);
    }
  };
  const write = (file: string, contents: string, reason: string) => {
    const state = observed.get(file) ?? operations.observeChangePath(root, file);
    if (state.kind !== "missing") return false;
    if (!inside(plan.root, file) && file !== vitestConfigPath) return false;
    work.operations.push({ kind: "create-file", path: file, automatic: true, contents,
      contentFingerprint: operations.contentFingerprint(contents), reason: { code: "client-testing-seed", message: reason } });
    return true;
  };

  const viteConfig = observed.get(viteConfigPath) ?? record(viteConfigPath);
  const vitestConfig = observed.get(vitestConfigPath) ?? record(vitestConfigPath);
  const setup = observed.get(plan.setupFile) ?? record(plan.setupFile);
  const localPath = (value: string) => applicationRoot && inside(applicationRoot, value)
    ? operations.path.relative(applicationRoot, value) : value;
  const localPaths = { ...proposed.paths, source: localPath(resolvedPlan.source),
    features: resolvedPlan.featureRoot ? localPath(proposed.paths.features!) : null, tests: localPath(resolvedPlan.root) };
  const seed = operations.createClientTestingSeed({ paths: localPaths }, [], selection);
  scanTestRoot(plan.source);
  scanTestRoot(plan.root);
  if (config.paths.tests && config.paths.tests !== plan.root) {
    scanTestRoot(config.paths.tests);
  }

  const parent = operations.path.dirname(plan.root);
  if (parent !== ".") {
    const parentState = observed.get(parent) ?? record(parent);
    if (parentState.kind !== "directory") {
      work.blockers.push({ code: "client-test-parent-missing", path: parent, actual: parentState.kind,
        message: "The parent directory for paths.tests must already exist before creating the client test root. Prepare that repository boundary, then recompute the plan." });
    }
  }

  if (viteConfig.kind !== "file") {
    task("configure-vitest-runner", "Add a Vitest configuration that composes with the application's actual Vite setup. MonoAtlas did not find a regular vite.config.js to compose safely.", { path: vitestConfigPath });
  } else if (vitestConfig.kind === "missing") {
    write(vitestConfigPath, seed.files["vitest.config.js"], "Vitest settings for mirrored client tests, jsdom, explicit imports, and the selected coverage mode.");
  } else if (vitestConfig.kind !== "file") {
    work.blockers.push({ code: "vitest-config-collision", path: vitestConfigPath, actual: vitestConfig.kind,
      message: "Preserve the existing path and resolve its kind before configuring client tests." });
  } else {
    task("merge-vitest-config", "Review the existing Vitest configuration and merge the client test include, E2E exclusion, jsdom environment, setup file, and coverage selection without replacing custom settings.", { path: vitestConfigPath });
  }

  if (setup.kind === "missing") {
    const rootState = observed.get(plan.root) ?? record(plan.root);
    if (rootState.kind === "missing") work.operations.push({ kind: "create-directory", path: plan.root, automatic: true,
      reason: { code: "client-testing-seed", message: "Dedicated root for mirrored client tests." } });
    else if (rootState.kind !== "directory") work.blockers.push({ code: "client-test-root-collision", path: plan.root, actual: rootState.kind,
      message: "Preserve the existing path and resolve its kind before creating the client test setup file." });
    write(plan.setupFile, seed.files[localPath(plan.setupFile)], "Shared DOM cleanup and jest-dom matchers for client tests.");
  } else if (setup.kind === "file") {
    task("review-client-test-setup", "Review the existing setup file and retain its custom behavior; the plan does not replace it.", { path: plan.setupFile });
  } else {
    work.blockers.push({ code: "client-test-setup-collision", path: plan.setupFile, actual: setup.kind,
      message: "Preserve the existing path and resolve its kind before configuring client tests." });
  }

  const manifestState = record(manifestPath);
  const manifestDirectory = operations.path.dirname(manifestPath);
  const configPath = operations.path.relative(manifestDirectory, vitestConfigPath) || "vitest.config.js";
  const commands = {
    test: `vitest run --config ${configPath}`,
    watch: `vitest --config ${configPath}`,
    coverage: `vitest run --config ${configPath} --coverage`,
  };
  let manifest: Record<string, unknown> = {};
  if (manifestState.kind === "file") {
    try { manifest = jsonObject(operations.readText(root, manifestPath), manifestPath); }
    catch (error) { task("review-test-dependencies", `Review package.json before adding test tooling dependencies: ${(error instanceof Error ? error.message : String(error))}`, { path: manifestPath }); }
  }
  const declarations = (field: string): Record<string, unknown> => isJsonObject(manifest[field]) ? manifest[field] : {};
  const declared = { ...declarations("dependencies"), ...declarations("devDependencies"), ...declarations("optionalDependencies") };
  const requiredDependencies = Object.entries(clientTestingCatalog.devDependencies).filter(([name]) =>
    coverage !== "none" || name !== "@vitest/coverage-v8");
  const missing = requiredDependencies.filter(([name]) => !declared[name]);
  if (missing.length) task("install-client-test-dependencies", "Add the missing test packages to the appropriate workspace package and install them using the repository package manager. Existing manifests are preserved.",
    { path: manifestPath, packages: Object.fromEntries(missing) });
  const scripts = declarations("scripts");
  const expectedScripts = { "test:client": commands.test, "test:client:watch": commands.watch,
    ...(coverage === "v8" ? { "test:client:coverage": commands.coverage } : {}) };
  for (const [name, command] of Object.entries(expectedScripts)) {
    if (scripts[name] === command) continue;
    task("add-client-test-script", scripts[name]
      ? `Review the existing "${name}" script and integrate the client test command without replacing its current behavior.`
      : `Add the "${name}" script to the owning package manifest.`, { path: manifestPath, script: name, command });
  }
  if (coverage === "none" && scripts["test:client:coverage"]) {
    task("review-disabled-client-coverage-script", "Keep the existing coverage script intact and review whether it should remain available while coverage is disabled in the client testing contract.",
      { path: manifestPath, script: "test:client:coverage", command: scripts["test:client:coverage"] });
  }

  task("review-client-test-types", `Review the TypeScript project configuration for application "${applicationId}" and include its test root so test files receive type checking.`,
    { path: [applicationRoot, "tsconfig.json"].filter(Boolean).join("/"), application: applicationId, testsRoot: plan.root });
  task("review-client-test-knip", `Review the repository Knip configuration and classify application "${applicationId}" test-only imports, setup files, and runner configuration without hiding production dead code.`,
    { path: "knip.json", application: applicationId, testsRoot: plan.root });

  function reviewExistingTests() {
    const reserved = new Set(["integration", "e2e", "fixtures", "support"]);
    const previousE2eRoot = config.paths.tests ? `${config.paths.tests}/e2e` : null;
    const previousSupportRoot = config.paths.tests ? `${config.paths.tests}/support` : null;
    const previousSetupFile = config.paths.tests ? `${config.paths.tests}/setup.ts` : null;
    const sourceTests = [];
    for (const entry of observation.entries) {
      const file = entry.path;
      if (entry.kind !== "file" || !testFile.test(file)) continue;
      if (inside(plan.e2eRoot, file) || previousE2eRoot && inside(previousE2eRoot, file) ||
          file === plan.setupFile || file === previousSetupFile || file.startsWith(`${plan.supportRoot}/`) ||
          previousSupportRoot && file.startsWith(`${previousSupportRoot}/`)) continue;
      if (inside(plan.source, file)) {
        sourceTests.push({ path: file, destination: `${plan.mirrorRoot}/${operations.path.relative(plan.source, file)}` });
        continue;
      }
      if (config.paths.tests && config.paths.tests !== plan.root && inside(config.paths.tests, file)) {
        sourceTests.push({ path: file, destination: `${plan.root}/${operations.path.relative(config.paths.tests, file)}` });
        continue;
      }
      if (inside(plan.root, file) && !isReserved(file) && !mirrorsSource(file)) {
        const relative = operations.path.relative(plan.root, file);
        const destination = inside(plan.mirrorRoot, file) ? undefined : `${plan.mirrorRoot}/${relative}`;
        sourceTests.push({ path: file, ...(destination ? { destination } : {}) });
      }
    }
    function isReserved(file: string) {
      const category = operations.path.relative(plan.root, file).split(/[\\/]/)[0];
      return reserved.has(category);
    }
    function mirrorsSource(file: string) {
      if (!inside(plan.mirrorRoot, file)) return false;
      const relative = operations.path.relative(plan.mirrorRoot, file);
      const sourceDirectory = operations.path.dirname(relative) === "." ? plan.source : `${plan.source}/${operations.path.dirname(relative)}`;
      const source = sourceDirectory;
      if (!observation.entries.some((entry) => entry.path === source)) observation.entries.push(operations.observeChangePath(root, source));
      return (observation.entries.find((entry) => entry.path === source)?.kind ?? "missing") === "directory";
    }
    if (sourceTests.length) task("review-existing-client-tests", "Review existing test files and place client tests under the matching source responsibility in the selected test root. MonoAtlas does not move or rewrite tests automatically.",
      { tests: sourceTests.sort((a, b) => a.path.localeCompare(b.path)) });
  }
  reviewExistingTests();

  task("review-client-testing-boundaries", "Confirm that browser journeys remain under the separate E2E root and are excluded from Vitest; automated linting applies only to Vitest test files.",
    { path: plan.e2eRoot });
  return plan;
}
