import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";
import { writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const timeout = 240_000;

function run(executable, args, cwd, allowedStatuses = [0]) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.ok(allowedStatuses.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function jsonCommand(cli, root, args, allowedStatuses = [0]) {
  const result = run(process.execPath, [cli, ...args, "--format", "json", "--full"], root, allowedStatuses);
  let value;
  try {
    value = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Expected JSON from matlas ${args[0]}: ${error.message}\n${result.stdout}\n${result.stderr}`);
  }
  return { ...result, value };
}

function valuesForKey(value, wantedKey, found = []) {
  if (!value || typeof value !== "object") return found;
  for (const [key, nested] of Object.entries(value)) {
    if (key === wantedKey) found.push(nested);
    valuesForKey(nested, wantedKey, found);
  }
  return found;
}

function diagnosticErrors(result) {
  return (result.diagnostics ?? []).filter(({ severity }) => severity === "error");
}

function diagnosticSummary(commandResult) {
  const result = commandResult.value;
  const counts = {};
  for (const diagnostic of result.diagnostics ?? []) {
    const key = `${diagnostic.severity}:${diagnostic.ruleId}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return {
    status: commandResult.status,
    counts,
    warnings: (result.diagnostics ?? []).filter(({ severity }) => severity === "warning").map(({ ruleId, location, message }) => ({
      ruleId,
      path: location?.file ?? null,
      message,
    })),
    errorDiagnostics: diagnosticErrors(result),
    commandErrors: result.errors ?? [],
  };
}

function warningDisposition(ruleId, summaries, explanation) {
  return {
    ruleId,
    countsByPhase: Object.fromEntries(Object.entries(summaries).map(([phase, summary]) =>
      [phase, summary.counts[`warning:${ruleId}`] ?? 0])),
    pathsByPhase: Object.fromEntries(Object.entries(summaries).map(([phase, summary]) =>
      [phase, summary.warnings.filter((warning) => warning.ruleId === ruleId).map(({ path }) => path)])),
    explanation,
    disposition: "Recorded for consumer review; no rule was disabled and no finding was suppressed.",
  };
}

function checkCommand(cli, root) {
  return jsonCommand(cli, root, ["check"], [0, 1]);
}

function assertNoCommandErrors(result, phase) {
  assert.deepEqual(result.value.errors ?? [], [], `${phase} reported command errors`);
}

function assertBoundaryPresent(result, code, relativePath, phase) {
  const matching = (result.value.diagnostics ?? []).filter((diagnostic) =>
    (diagnostic.code ?? diagnostic.ruleId) === code &&
    String(diagnostic.location?.file ?? diagnostic.path ?? diagnostic.file ?? "").replaceAll("\\", "/").endsWith(relativePath));
  assert.equal(matching.length, 1,
    `${phase} must report exactly one ${code} diagnostic at ${relativePath}; got ${JSON.stringify(result.value.diagnostics ?? [])}`);
  return matching[0];
}

function runRuntimeProbe(root, source, phase) {
  const result = run(process.execPath, ["--input-type=module", "--eval", source], root);
  return { status: result.status, output: result.stdout.trim(), stderr: result.stderr.trim(), phase };
}

/**
 * Exercise adoption against the packed public CLI in an existing consumer repository.
 * The caller owns `scratch`; this helper creates a uniquely named child and leaves it for
 * the caller to inspect or remove.
 */
export async function runPilotAdoption({ scratch, tarballs }) {
  assert.ok(typeof scratch === "string" && path.isAbsolute(scratch), "scratch must be an absolute path");
  assert.ok(Array.isArray(tarballs) && tarballs.length > 0, "tarballs must contain local package tarballs");
  for (const tarball of tarballs) {
    assert.ok(path.isAbsolute(tarball) && fs.statSync(tarball).isFile(), `Missing absolute package tarball: ${tarball}`);
  }

  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, "pilot-adoption-"));
  const sentinels = [
    "package.json",
    "tsconfig.json",
    "src/app/index.js",
    "src/app/main.ts",
    "src/app/assets.d.ts",
    "src/shared/ui/presentation.js",
    "src/shared/ui/styles/globals.css",
    "src/features/orders/infrastructure/http/client.ts",
    "src/features/orders/index.js",
    "src/features/orders/domain/order-total.js",
    "src/features/orders/domain/order-types.ts",
  ];

  write(root, "package.json", `${JSON.stringify({
    name: "existing-react-consumer",
    version: "1.0.0",
    private: true,
    type: "module",
    dependencies: {
      ...nativeTypeScriptDevDependencies,
      react: "^19.0.0",
      "react-dom": "^19.0.0",
      "@types/react": "^19.0.0",
      "@types/react-dom": "^19.0.0",
    },
  }, null, 2)}\n`);
  write(root, "tsconfig.json", `${JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      paths: { "@/*": ["./src/*"] },
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    },
    include: ["src/**/*.ts"],
  }, null, 2)}\n`);
  write(root, "src/features/orders/domain/order-total.js", `export async function loadTotal(subtotal, url) {
  const response = await fetch(url);
  const { shipping } = await response.json();
  return subtotal + shipping;
}
`);
  write(root, "src/app/index.js", `export const applicationSurface = "existing-app";
`);
  write(root, "src/app/main.ts", `import "@/shared/ui/styles/globals.css";
import { createElement } from "react";
import { createRoot } from "react-dom/client";

const rootElement = document.getElementById("root");
if (rootElement) createRoot(rootElement).render(createElement("main"));
`);
  write(root, "src/app/assets.d.ts", `declare module "*.css";
`);
  write(root, "src/shared/ui/presentation.js", `export const SharedPresentation = "ready";
`);
  write(root, "src/shared/ui/styles/globals.css", `:root { color-scheme: light; }
`);
  write(root, "src/features/orders/infrastructure/http/client.ts", `type HttpResponse = { json(): Promise<{ shipping: number }> };
type FetchLike = (url: string) => Promise<HttpResponse>;

export function createHttpClient(fetchImpl: FetchLike = fetch): (url: string) => Promise<{ shipping: number }> {
  return async function getJson(url: string) {
    const response = await fetchImpl(url);
    return response.json();
  };
}
`);
  write(root, "src/features/orders/index.js", `export const featureSurface = "orders";
`);
  write(root, "src/features/orders/domain/order-types.ts", `type Order = { id: string; subtotal: number };
export function isOrder(value: unknown): value is Order {
  return typeof value === "object" && value !== null && "id" in value;
}
`);
  run("git", ["init", "--quiet"], root);

  run(npm, ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--omit=dev", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], root);
  const cli = path.join(root, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "The packed CLI must be installed in the consumer fixture");
  const analyzerRequire = createRequire(path.join(root, "package.json"));
  const configEntry = analyzerRequire.resolve("@monoatlas/analyzer/config");
  const configApi = await import(pathToFileURL(configEntry).href);
  const typescript = createRequire(configEntry)("typescript");
  assert.equal(typeof typescript.transpileModule, "function",
    "the installed analyzer TypeScript dependency must expose single-file transpilation");
  const httpClientSourcePath = path.join(root, "src/features/orders/infrastructure/http/client.ts");
  const transpileResult = typescript.transpileModule(fs.readFileSync(httpClientSourcePath, "utf8"), {
    fileName: "client.ts",
    reportDiagnostics: true,
    compilerOptions: { target: typescript.ScriptTarget.ES2022, module: typescript.ModuleKind.ESNext },
  });
  const transpileErrors = (transpileResult.diagnostics ?? [])
    .filter(({ category }) => category === typescript.DiagnosticCategory.Error)
    .map(({ messageText }) => typescript.flattenDiagnosticMessageText(messageText, "\n"));
  assert.deepEqual(transpileErrors, [], "the authored HTTP client must transpile without syntax errors");
  const emitRoot = fs.mkdtempSync(path.join(scratch, "pilot-adoption-http-client-"));
  const transpiledHttpClientPath = path.join(emitRoot, "client.mjs");
  fs.writeFileSync(transpiledHttpClientPath, transpileResult.outputText);
  const emittedRelativePath = path.relative(root, transpiledHttpClientPath);
  const portableHttpClientEmit = {
    compiler: "typescript",
    compilerVersion: typescript.version,
    source: path.relative(root, httpClientSourcePath),
    emittedFormat: "ESNext .mjs",
    pathOutsideAnalyzedRoot: emittedRelativePath === ".." || emittedRelativePath.startsWith(`..${path.sep}`),
    diagnostics: transpileErrors.length,
  };
  assert.equal(portableHttpClientEmit.pathOutsideAnalyzedRoot, true,
    "the runtime probe emit must stay outside the analyzed consumer tree");

  const sourceBeforeInit = Object.fromEntries(sentinels.map((relative) =>
    [relative, fs.readFileSync(path.join(root, relative), "utf8")]));
  const init = run(process.execPath, [cli, "init", "--no-install-scripts"], root);
  const changedByInit = sentinels.filter((relative) =>
    fs.readFileSync(path.join(root, relative), "utf8") !== sourceBeforeInit[relative]);
  assert.deepEqual(changedByInit, [], "init must preserve existing manifests, TS config, and source bytes");
  const configPath = path.join(root, ".monoatlas/config.yaml");
  assert.ok(fs.existsSync(configPath), "init must materialize a complete MonoAtlas config");
  const initializedConfig = configApi.loadConfig(root);
  const initializedConfiguration = configApi.readRepositoryConfig(root);
  const initializedAuthoredConfig = initializedConfiguration.authored;
  const configSnapshot = (configuration) => new Map(configuration.configurationMounts.map(({ file }) =>
    [file, fs.readFileSync(path.join(root, file), "utf8")]));
  const restoreConfigSnapshot = (snapshot) => snapshot.forEach((contents, file) =>
    fs.writeFileSync(path.join(root, file), contents));
  const rootApplication = Object.entries(initializedConfig.applications ?? {}).find(([, application]) =>
    initializedConfig.workspaces?.[application.workspaceId]?.root === ".");
  assert.ok(rootApplication, "init must assign the root React project to an explicit application owner");
  const [applicationId, application] = rootApplication;
  assert.ok(application.units.includes("orders"), "init must assign the existing feature to its application owner");
  assert.ok(application.architecture && typeof application.architecture === "object",
    "init must materialize architecture at the application that owns the source tree");
  assert.equal(initializedConfig.tooling.paths.packages, null,
    "init must leave package tooling disabled when the existing consumer declares no package root");
  assert.equal(Object.hasOwn(initializedAuthoredConfig, "configVersion"), false,
    "the initialized public configuration must not include configVersion");
  const backendWorkspace = Object.entries(initializedConfig.workspaces ?? {}).find(([, workspace]) => workspace.root === "server");
  if (backendWorkspace) {
    const [workspaceId] = backendWorkspace;
    assert.ok(Object.values(initializedConfig.unmanaged ?? {}).some((owner) => owner.workspaceId === workspaceId),
      "any discovered backend workspace must receive explicit unmanaged ownership");
  }
  const initialCheck = checkCommand(cli, root);
  assertNoCommandErrors(initialCheck, "initial check");
  assertBoundaryPresent(initialCheck, "BOUNDARY-037",
    "src/features/orders/domain/order-total.js", "initial check");
  assertBoundaryPresent(initialCheck, "STRUCTURE-006",
    "src/features/orders/infrastructure/http", "initial check");
  assert.deepEqual(diagnosticErrors(initialCheck.value).map(({ ruleId }) => ruleId).sort(),
    ["BOUNDARY-037", "STRUCTURE-006"],
    "initialization must expose the existing domain effect and undeclared HTTP boundary without altering authored sources");

  const initializedSnapshot = configSnapshot(initializedConfiguration);
  const authoredPartial = structuredClone(initializedAuthoredConfig);
  authoredPartial.applications[applicationId].architecture = {};
  writeSeedConfiguration(root, initializedConfiguration, authoredPartial);
  const partialBeforeProposal = configSnapshot(configApi.readRepositoryConfig(root));
  const partialProposal = jsonCommand(cli, root, ["config", "--proposal"], [0, 1]);
  assert.equal(partialProposal.value.ok, false,
    "the proposal command must reject an incomplete architecture instead of reconstructing missing declarations");
  assert.equal(partialProposal.value.proposal, null,
    "an invalid authored architecture must not be silently materialized as a proposal");
  assert.ok((partialProposal.value.errors ?? []).some(({ code }) => code === "CONFIG_PROPOSAL_INVALID"),
    "an incomplete proposal must report the public configuration validation error");
  assert.deepEqual(configSnapshot(configApi.readRepositoryConfig(root)), partialBeforeProposal,
    "refusing an incomplete proposal must preserve the authored partial config");

  restoreConfigSnapshot(initializedSnapshot);
  const completeConfiguration = configApi.readRepositoryConfig(root);
  const completeBeforeProposal = configSnapshot(completeConfiguration);
  const proposalResult = jsonCommand(cli, root, ["config", "--proposal"]);
  assert.equal(proposalResult.value.ok, true, "a complete authored architecture must produce a read-only proposal");
  assert.ok(proposalResult.value.proposal?.applications?.[applicationId]?.architecture &&
    typeof proposalResult.value.proposal.applications[applicationId].architecture === "object",
  "the proposal must explicitly materialize architecture on its owning application");
  assert.deepEqual(proposalResult.value.originalContractIssues, [],
    "a valid complete config must not be reported as having original contract issues");
  assert.equal(Object.hasOwn(proposalResult.value.proposal, "configVersion"), false,
    "the canonical proposal must not include configVersion");
  assert.deepEqual(proposalResult.value.introducedDeclarations, [],
    "validating a complete authored config must not claim it introduced declarations");
  const proposalReadOnly = configSnapshot(configApi.readRepositoryConfig(root));
  assert.deepEqual(proposalReadOnly, completeBeforeProposal,
    "proposal generation must not mutate the authored complete config");

  restoreConfigSnapshot(initializedSnapshot);
  write(root, "packages/legacy-adapter/package.json", `${JSON.stringify({
    name: "legacy-adapter",
    version: "1.0.0",
    private: true,
    type: "module",
    exports: "./index.js",
  }, null, 2)}\n`);
  write(root, "packages/legacy-adapter/index.js", `export const legacyAdapterEntry = "legacy-adapter";
`);
  write(root, "packages/legacy-adapter/src/domain/model.js", `export const legacyModel = { kind: "flat-package" };
`);
  write(root, "server/src/legacy-handler.js", `export function legacyHandler(request) { return request; }
`);
  const packageInspection = jsonCommand(cli, root, ["inspect", "packages/legacy-adapter/src/domain/model.js"]).value;
  assert.equal(packageInspection.package, undefined,
    "inspection must not infer a standalone package from a nested manifest");
  assert.equal(packageInspection.packageId, null);
  assert.deepEqual(packageInspection.owner, { kind: "application", applicationId, workspaceId: application.workspaceId });
  assert.equal(packageInspection.boundaryPath, ".");
  assert.equal(packageInspection.role, null);
  const packageRoles = valuesForKey(packageInspection, "role");
  assert.ok(!packageRoles.some((role) => typeof role === "string"),
    "inspection must not infer package architecture roles without a package owner");
  const backendInspection = jsonCommand(cli, root, ["inspect", "server/src/legacy-handler.js"]).value;
  assert.deepEqual(backendInspection.owner, { kind: "application", applicationId, workspaceId: application.workspaceId });
  assert.equal(backendInspection.packageId, null);
  assert.equal(backendInspection.boundaryPath, ".");
  assert.equal(backendInspection.role, null);
  const backendRoles = valuesForKey(backendInspection, "role");
  assert.ok(!backendRoles.some((role) => typeof role === "string"),
    "inspection must not infer architecture roles for a path outside declared application layers");
  const unregisteredManifestCheck = checkCommand(cli, root);
  assert.ok((unregisteredManifestCheck.value.errors ?? []).some(({ code, field }) =>
    code === "nested-manifest" && field === "packages/legacy-adapter/package.json"),
  "analysis must refuse a nested package manifest that has no explicit workspace owner");
  const unregisteredManifestPath = path.join(root, "packages/legacy-adapter/package.json");
  fs.unlinkSync(unregisteredManifestPath);
  const unregisteredManifestRemovedForAnalysis = !fs.existsSync(unregisteredManifestPath);
  assert.equal(unregisteredManifestRemovedForAnalysis, true,
    "the refused unowned manifest must be removed before subsequent clean analysis phases");
  const packageInspectionEvidence = {
    path: packageInspection.path,
    status: packageInspection.status,
    owner: packageInspection.owner,
    scope: packageInspection.scope,
    applicationId: packageInspection.applicationId,
    packageId: packageInspection.packageId,
    boundaryPath: packageInspection.boundaryPath,
    role: packageInspection.role,
    package: packageInspection.package ?? null,
    node: packageInspection.node ? {
      nodeId: packageInspection.node.nodeId,
      role: packageInspection.node.role,
      kind: packageInspection.node.kind,
      description: packageInspection.node.description,
    } : null,
    analysis: packageInspection.analysis,
  };
  const backendInspectionEvidence = {
    path: backendInspection.path,
    status: backendInspection.status,
    owner: backendInspection.owner,
    scope: backendInspection.scope,
    applicationId: backendInspection.applicationId,
    packageId: backendInspection.packageId,
    boundaryPath: backendInspection.boundaryPath,
    role: backendInspection.role,
    existence: backendInspection.existence,
    package: backendInspection.package ?? null,
    node: backendInspection.node ? {
      nodeId: backendInspection.node.nodeId,
      role: backendInspection.node.role,
      kind: backendInspection.node.kind,
      description: backendInspection.node.description,
    } : null,
    analysis: backendInspection.analysis,
  };

  const adoptedConfig = structuredClone(proposalResult.value.proposal);
  adoptedConfig.applications[applicationId].architecture.features.orders.extensions["backend-integration"] = true;
  adoptedConfig.applications[applicationId].architecture.features.orders.decisions["api-operations"] = "read-write";
  adoptedConfig.applications[applicationId].architecture.features.orders.decisions["api-contracts"] = "dto";
  adoptedConfig.applications[applicationId].architecture.decisions["http-client"] = "feature";
  write(root, "src/features/orders/infrastructure/api/shipping-api.js", `export function createShippingLoader(getJson) {
  return async function loadShipping(url) {
    const { shipping } = await getJson(url);
    return shipping;
  };
}
`);
  writeSeedConfiguration(root, configApi.readRepositoryConfig(root), adoptedConfig);
  const adoptedSnapshot = configSnapshot(configApi.readRepositoryConfig(root));
  const adoptedArchitecture = configApi.readRepositoryConfig(root).parsed.applications[applicationId].architecture;
  assert.equal(adoptedArchitecture.features.orders.extensions["backend-integration"], true);
  assert.equal(adoptedArchitecture.decisions["http-client"], "feature");
  configApi.loadConfig(root);
  const adoptedCheck = checkCommand(cli, root);
  assertNoCommandErrors(adoptedCheck, "adopted proposal check");
  const originalBoundary = assertBoundaryPresent(adoptedCheck, "BOUNDARY-037",
    "src/features/orders/domain/order-total.js", "adopted proposal check");
  assert.deepEqual(diagnosticErrors(adoptedCheck.value).map(({ ruleId }) => ruleId), ["BOUNDARY-037"],
    "the active proposal and backend integration choice should surface only the known domain effect issue");
  const beforeRefactor = runRuntimeProbe(root, `
    import assert from "node:assert/strict";
    import { loadTotal } from ${JSON.stringify(pathToFileURL(path.join(root, "src/features/orders/domain/order-total.js")).href)};
    globalThis.fetch = async (url) => {
      assert.equal(url, "https://example.test/shipping");
      return { json: async () => ({ shipping: 4 }) };
    };
    assert.equal(await loadTotal(10, "https://example.test/shipping"), 14);
  `, "before-refactor");

  write(root, "src/features/orders/domain/order-total.js", `export function calculateTotal(subtotal, shipping) {
  return subtotal + shipping;
}
`);
  write(root, "src/features/orders/application/use-cases/order-total.js", `export async function loadOrderTotal(subtotal, calculateTotal, loadShipping) {
  return calculateTotal(subtotal, await loadShipping());
}
`);
  write(root, "src/features/orders/composition/orders.js", `export function createOrderTotalComposition({
  calculateTotal,
  loadOrderTotal,
  createHttpClient,
  createShippingLoader,
  fetchImpl = globalThis.fetch,
}) {
  const loadShipping = createShippingLoader(createHttpClient(fetchImpl));
  return (subtotal, url) => loadOrderTotal(subtotal, calculateTotal, () => loadShipping(url));
}
`);
  const repairedCheck = checkCommand(cli, root);
  assertNoCommandErrors(repairedCheck, "repaired architecture check");
  assert.deepEqual(diagnosticErrors(repairedCheck.value), [],
    "the repaired consumer must finish with no error diagnostics");
  const remainingBoundary = (repairedCheck.value.diagnostics ?? []).filter((diagnostic) =>
    (diagnostic.code ?? diagnostic.ruleId) === "BOUNDARY-037" &&
    String(diagnostic.location?.file ?? diagnostic.path ?? diagnostic.file ?? "").replaceAll("\\", "/").endsWith("src/features/orders/domain/order-total.js"));
  assert.deepEqual(remainingBoundary, [], "the explicit domain/application/infrastructure refactor must resolve BOUNDARY-037");
  const afterRefactor = runRuntimeProbe(root, `
    import assert from "node:assert/strict";
    import { calculateTotal } from ${JSON.stringify(pathToFileURL(path.join(root, "src/features/orders/domain/order-total.js")).href)};
    import { loadOrderTotal } from ${JSON.stringify(pathToFileURL(path.join(root, "src/features/orders/application/use-cases/order-total.js")).href)};
    import { createHttpClient } from ${JSON.stringify(pathToFileURL(transpiledHttpClientPath).href)};
    import { createShippingLoader } from ${JSON.stringify(pathToFileURL(path.join(root, "src/features/orders/infrastructure/api/shipping-api.js")).href)};
    import { createOrderTotalComposition } from ${JSON.stringify(pathToFileURL(path.join(root, "src/features/orders/composition/orders.js")).href)};
    const loadTotal = createOrderTotalComposition({ calculateTotal, loadOrderTotal, createHttpClient, createShippingLoader,
      fetchImpl: async (url) => {
        assert.equal(url, "https://example.test/shipping");
        return { json: async () => ({ shipping: 4 }) };
      },
    });
    const result = await loadTotal(10, "https://example.test/shipping");
    assert.equal(result, 14);
    process.stdout.write(String(result));
  `, "after-refactor");

  fs.writeFileSync(configPath, `${fs.readFileSync(configPath, "utf8")}unknownPolicy: true\n`);
  const malformedBefore = fs.readFileSync(configPath, "utf8");
  const malformedProposal = jsonCommand(cli, root, ["config", "--proposal"], [0, 1]);
  assert.equal(malformedProposal.value.ok, false, "unknown declarations must block proposal generation");
  assert.equal(malformedProposal.value.proposal, null, "invalid authored config must not be silently materialized");
  assert.ok((malformedProposal.value.errors ?? []).some(({ code, message }) =>
    code === "CONFIG_PROPOSAL_INVALID" && message.includes("unknownPolicy: Unknown declaration")),
  "the malformed proposal error must identify the unknown declaration");
  const malformedPreservedOnRefusal = fs.readFileSync(configPath, "utf8") === malformedBefore;
  assert.equal(malformedPreservedOnRefusal, true,
    "a refused proposal must preserve the malformed authored file for review");
  restoreConfigSnapshot(adoptedSnapshot);
  configApi.loadConfig(root);

  const checkSummaries = {
    initialized: diagnosticSummary(initialCheck),
    adopted: diagnosticSummary(adoptedCheck),
    repaired: diagnosticSummary(repairedCheck),
  };
  const warningDispositions = [
    warningDisposition("DEAD-001", checkSummaries,
      "Knip did not recognize the legacy tree's runtime entrypoints and flags preserved files without static consumers. These findings remain visible for the consumer to map to its actual app/package entrypoints; the helper does not suppress them."),
    warningDisposition("DEPS-001", checkSummaries,
      "The minimal fixture has no build/dev script or Vite entry config for Knip to connect the React bootstrap to the manifest. The bootstrap imports React and React DOM and typecheck passes; retain the runtime declarations and review Knip entry configuration in the real consumer."),
  ];

  const report = {
    apiVersion: "monoatlas.pilot-adoption/v1",
    root,
    phases: {
      initialization: {
        command: "matlas init --no-install-scripts",
        output: init.stdout.trim(),
        preservedFiles: sentinels,
        changedPreservedFiles: changedByInit,
        completeConfig: true,
        applicationId,
        applicationWorkspace: initializedConfig.workspaces[application.workspaceId],
        applicationArchitecture: application.architecture,
        paths: {
          features: initializedConfig.tooling.paths.features,
          packages: initializedConfig.tooling.paths.packages,
          tsconfig: initializedConfig.tooling.paths.tsconfig ?? null,
        },
        initialCheck: checkSummaries.initialized,
      },
      discovery: {
        inspectedNestedPackageDirectory: packageInspectionEvidence,
        inspectedBackendOutsideAppArchitecture: backendInspectionEvidence,
        unregisteredNestedManifestRefused: (unregisteredManifestCheck.value.errors ?? []).some(({ code }) => code === "nested-manifest"),
        unregisteredManifestRemovedForCleanPhases: unregisteredManifestRemovedForAnalysis,
      },
      proposal: {
        command: "matlas config --proposal --format json --full",
        ok: proposalResult.value.ok,
        introducedDeclarations: proposalResult.value.introducedDeclarations,
        originalContractIssues: proposalResult.value.originalContractIssues,
        incompleteArchitectureRefused: partialProposal.value.ok === false && partialProposal.value.proposal === null,
        incompleteArchitectureErrors: partialProposal.value.errors,
        configUnchanged: proposalReadOnly,
        deliberateAdoptionAdjustments: [{
          declaration: `applications.${applicationId}.architecture.features.orders.extensions.backend-integration`,
          value: true,
          authoredWith: "materializeRepositoryConfig public API",
          reason: "The shipping endpoint adapter belongs to orders; the accepted proposal is adjusted to use feature-owned HTTP transport.",
        }, {
          declaration: `applications.${applicationId}.architecture.features.orders.decisions.api-operations`,
          value: "read-write",
          authoredWith: "materializeRepositoryConfig public API",
          reason: "The backend integration extension requires an explicit operations organization choice.",
        }, {
          declaration: `applications.${applicationId}.architecture.features.orders.decisions.api-contracts`,
          value: "dto",
          authoredWith: "materializeRepositoryConfig public API",
          reason: "The backend integration extension requires an explicit API contract representation.",
        }, {
          declaration: `applications.${applicationId}.architecture.decisions.http-client`,
          value: "feature",
          authoredWith: "materializeRepositoryConfig public API",
          reason: "Avoid a repository-wide shared HTTP client for a single feature-owned endpoint.",
        }],
      },
      adoptedCheck: {
        ...checkSummaries.adopted,
        boundary: originalBoundary,
      },
      repairedCheck: {
        ...checkSummaries.repaired,
        priorBoundaryResolved: remainingBoundary.length === 0,
      },
      behavior: { beforeRefactor, afterRefactor, portableHttpClientEmit },
      malformedProposal: {
        ok: malformedProposal.value.ok,
        proposalIsNull: malformedProposal.value.proposal === null,
        originalContractIssues: malformedProposal.value.originalContractIssues,
        errors: malformedProposal.value.errors,
        filePreservedOnRefusal: malformedPreservedOnRefusal,
      },
    },
    evidence: [
      "The installed CLI initialized an existing Git repository without changing its manifests, TypeScript config, or source bytes.",
      "The generated configuration loaded as a complete contract with a root application owner and application-local architecture.",
      "Inspection did not infer package ownership from a nested manifest or architecture roles for a backend path outside the application layers.",
      "The proposal command refused an incomplete architecture without rewriting it, then returned a read-only proposal for the complete authored config; the public materializer recorded orders backend integration as an explicit adoption choice.",
      "Initialization exposed the existing domain effect and undeclared HTTP boundary. Adopting backend integration declared feature-owned transport at src/features/orders/infrastructure/http/client.ts while preserving the BOUNDARY-037 finding until the domain refactor.",
      "A behavior-preserving move of direct I/O to infrastructure resolved the domain boundary diagnostic; the authored TypeScript HTTP client was transpiled through the installed compiler to an ES module outside the analyzed tree, and the runtime probe returned 14.",
      "An unknown declaration refused proposal generation without rewriting the authored file.",
    ],
    warningDispositions,
    limitations: [
      "Init discovery is heuristic: the consumer must review the root application owner and any nested package or backend paths before accepting architecture declarations.",
      "The config proposal is text/JSON output and requires an explicit human or caller write to adopt; this helper does not treat a proposal as active configuration.",
      "Nested package-like directories do not become package owners from their manifests alone; package ownership and architecture remain explicit configuration decisions.",
    ],
  };
  return report;
}
