import {
  type AuthoredPackageArchitecture, type AuthoredServerArchitecture,
  type ConfigurePackagePortsChangeRequest, ownerArchitectureSchemas, packageFeaturePolicy,
  packageFeatureRoot, packagePortEntrypoints, projectOwnerArchitecture, projectPackageArchitecture,
  validateDeclarations,
} from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import { assertChangeFields, assertRepositoryPath, createMonorepoPlanContext, finishMonorepoPlan } from "#src/features/changes/application/monorepo-plan.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import { planHttpRuntimeOptions } from "#src/features/changes/application/plan-http-runtime-options.js";
import {
  isServerRuntimeSettingsChange, planServerBackgroundRuntime,
} from "#src/features/changes/application/plan-server-background-runtime.js";
import type {
  ChangeInput, PlanningServices, RepositoryDraft, ServerDraft,
} from "#src/features/changes/application/planning-services.types.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";

type Package = RepositoryDraft["packages"][string];
type Entry = NonNullable<Package["contract"]>["entries"][string];
type Request = ConfigurePackagePortsChangeRequest
  | { kind: "configure-server"; application: string; architecture: ServerDraft }
  | { kind: "add-subpath"; packageId: string; subpath: string; entry: Entry }
  | { kind: "configure-package"; packageId: string; architecture?: AuthoredPackageArchitecture; policy?: Partial<Package["policy"]>; capabilities?: Package["capabilities"]; contract?: Package["contract"] };

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const packageIdPattern = /^[a-z][a-z0-9-]*$/;
const subpathPattern = /^\.\/[A-Za-z0-9_./-]+$/;

function mergeRecord<T extends object>(current: T, proposed: object): T {
  const merged = structuredClone(current) as T & Record<string, unknown>;
  for (const [key, value] of Object.entries(proposed)) {
    (merged as Record<string, unknown>)[key] = object(value) && object(merged[key]) ? mergeRecord(merged[key], value) : structuredClone(value);
  }
  return merged;
}

function packageFor(context: PlanContext, packageId: string) {
  if (typeof packageId !== "string" || !packageIdPattern.test(packageId)) throw new TypeError("packageId must be a normalized package ID.");
  const pkg = context.target.packages?.[packageId];
  if (!pkg) {
    context.block("package-not-found", `.monoatlas/config.yaml`, `Declare package "${packageId}" before changing its public contract.`);
    return null;
  }
  const workspace = context.target.workspaces?.[pkg.workspaceId];
  if (!workspace) {
    context.block("package-workspace-missing", ".monoatlas/config.yaml", `Package "${packageId}" has no explicit workspace declaration.`);
    return null;
  }
  return { pkg, root: workspace.root, manifest: workspace.manifest! };
}

function assertPackageEntry(entry: Entry) {
  if (!object(entry)) throw new TypeError("entry must be a complete package contract entry.");
  const allowed = ["source", "capabilities", "kind"];
  for (const key of Object.keys(entry)) if (!allowed.includes(key)) throw new TypeError(`Unknown package entry field: ${key}.`);
  for (const key of allowed) if (!Object.hasOwn(entry, key)) throw new TypeError(`Package entry requires ${key}.`);
  assertRepositoryPath(entry.source);
  if (!Array.isArray(entry.capabilities) || entry.capabilities.length === 0 || new Set(entry.capabilities).size !== entry.capabilities.length ||
      entry.capabilities.some((capability) => !["browser", "node", "tooling"].includes(capability))) {
    throw new TypeError("Package entry capabilities must be a non-empty list of unique browser, node, or tooling capabilities.");
  }
  if (!["runtime", "types", "asset", "test-support", "tooling"].includes(entry.kind)) throw new TypeError("Package entry kind is not supported.");
}

function exportTargets(source: string, distribution: string | undefined, rootExport: unknown) {
  if (!object(rootExport) || typeof rootExport.types !== "string" || typeof rootExport.import !== "string" ||
      typeof rootExport.default !== "string" || rootExport.import !== rootExport.default) return null;
  if (distribution === "source") {
    if (rootExport.types !== "./src/index.ts" || rootExport.import !== "./src/index.ts") return null;
    return { types: `./${source}`, import: `./${source}`, default: `./${source}` };
  }
  if (rootExport.types !== "./dist/index.d.ts" || rootExport.import !== "./dist/index.js") return null;
  if (!source.startsWith("src/") || !/\.tsx?$/.test(source)) return null;
  const output = source.slice(4).replace(/\.tsx?$/, ".js");
  return { types: `./dist/${output.replace(/\.js$/, ".d.ts")}`, import: `./dist/${output}`, default: `./dist/${output}` };
}

function addManifestSubpath(context: PlanContext, packageInfo: NonNullable<ReturnType<typeof packageFor>>, subpath: string, entry: Entry) {
  if (packageInfo.manifest !== `${packageInfo.root}/package.json`) {
    context.task("wire-package-export", packageInfo.manifest,
      "Review the package manifest location and add the matching package export while preserving its other conditions.");
    return;
  }
  const manifestState = context.observe(packageInfo.manifest);
  if (manifestState.kind !== "file") {
    context.task("wire-package-export", packageInfo.manifest,
      "Add the requested subpath to the package manifest after confirming its build output and export conditions.");
    return;
  }
  let manifest: unknown;
  try { manifest = JSON.parse(context.read(packageInfo.manifest)); }
  catch (error) {
    context.block("package-manifest-invalid", packageInfo.manifest, `Repair the package manifest before adding an export: ${(error instanceof Error ? error.message : String(error))}`);
    return;
  }
  if (!object(manifest) || !object(manifest.exports)) {
    context.task("wire-package-export", packageInfo.manifest,
      "Add the requested subpath to the package manifest after confirming its build output and export conditions.");
    return;
  }
  const exportKey = subpath === "." ? "." : subpath;
  if (Object.hasOwn(manifest.exports, exportKey)) {
    context.block("package-export-conflict", packageInfo.manifest, `Preserve the existing "${exportKey}" export and review the requested contract conflict.`);
    return;
  }
  const targets = exportTargets(entry.source, packageInfo.pkg.contract?.distribution, manifest.exports["."]);
  if (!targets) {
    context.task("wire-package-export", packageInfo.manifest,
      "Add the requested export only after confirming the package's source/build mapping and condition order.");
    return;
  }
  manifest.exports[exportKey] = targets;
  context.update(packageInfo.manifest, `${JSON.stringify(manifest, null, 2)}\n`, "package-subpath-export");
}

type AuthoredServer = { kind: "configure-server"; application: string; architecture: AuthoredServerArchitecture };
function authoredServer(request: Request | AuthoredServer): request is AuthoredServer {
  return request.kind === "configure-server" && object(request.architecture) && Object.hasOwn(request.architecture, "extensions");
}

function projectChangeRequest(request: Request | AuthoredServer): Request {
  if (authoredServer(request)) {
    const issues = validateDeclarations(ownerArchitectureSchemas["node-server"], request.architecture, "architecture");
    if (issues.length) throw new TypeError(`${issues[0].field}: ${issues[0].message}`);
    return { ...request, architecture: projectOwnerArchitecture("node-server", request.architecture).architecture as ServerDraft };
  }
  if (request.kind === "configure-package" && Object.hasOwn(request, "architecture")) {
    assertChangeFields(request, ["kind", "packageId", "capabilities", "architecture"], ["kind", "packageId", "architecture"]);
    const { architecture, ...change } = request;
    const issues = validateDeclarations(ownerArchitectureSchemas.package, architecture, "architecture");
    if (issues.length) throw new TypeError(`${issues[0].field}: ${issues[0].message}`);
    return { ...change, ...projectPackageArchitecture(architecture!) } as Request;
  }
  return request;
}

/** Plan explicit package API, package policy/capability, and server architecture changes. */
export function planMonorepoContract(input: ChangeInput, operations: PlanningServices): ChangePlan {
  const request = input?.change as Request | AuthoredServer;
  if (!object(request)) throw new TypeError("A change must be an object.");
  const change = projectChangeRequest(request);
  const authoredPackage = request.kind === "configure-package" && Object.hasOwn(request, "architecture");
  function validateChange() {
    if (change.kind === "configure-ports-and-adapters") {
      assertChangeFields(change, ["kind", "scope", "extensions", "decisions"], ["kind", "scope", "extensions", "decisions"]);
      if (!object(change.scope) || change.scope.kind !== "package" ||
          Object.keys(change.scope).some((key) => !["kind", "packageId", "feature"].includes(key)) ||
          (Object.hasOwn(change.scope, "feature") && (typeof change.scope.feature !== "string" || !change.scope.feature)) ||
          typeof change.scope.packageId !== "string" || !packageIdPattern.test(change.scope.packageId)) {
        throw new TypeError('Package ports-and-adapters changes require scope: { kind: "package", packageId: "<id>" }.');
      }
      if (!object(change.extensions) || Object.keys(change.extensions).length !== 1 ||
          typeof change.extensions["ports-and-adapters"] !== "boolean") {
        throw new TypeError('extensions must contain only "ports-and-adapters" with a boolean value.');
      }
      const enabled = change.extensions["ports-and-adapters"];
      if (!object(change.decisions) || Object.keys(change.decisions).length !== 1 ||
          (enabled ? !["flat", "directional"].includes(change.decisions["ports-and-adapters-layout"]!)
            : change.decisions["ports-and-adapters-layout"] !== null)) {
        throw new TypeError(`decisions must set "ports-and-adapters-layout" to ${enabled ? '"flat" or "directional"' : "null"}.`);
      }
    } else if (change.kind === "add-subpath") {
      assertChangeFields(change, ["kind", "packageId", "subpath", "entry"]);
      if (typeof change.subpath !== "string" || !subpathPattern.test(change.subpath) ||
          change.subpath.slice(2).split("/").some((part) => !part || part === "." || part === "..")) {
        throw new TypeError("subpath must be a package export key such as ./client.");
      }
      assertPackageEntry(change.entry);
    } else if (change.kind === "configure-package") {
      assertChangeFields(change, ["kind", "packageId", "capabilities", "contract", "policy"], ["kind", "packageId"]);
      if (!["capabilities", "contract", "policy"].some((field) => Object.hasOwn(change, field))) {
        throw new TypeError("configure-package requires at least one of capabilities, contract, or policy.");
      }
      if (Object.hasOwn(change, "capabilities") && (!Array.isArray(change.capabilities) || change.capabilities.length === 0 ||
          new Set(change.capabilities).size !== change.capabilities.length || change.capabilities.some((value) => !["browser", "node", "tooling"].includes(value)))) {
        throw new TypeError("capabilities must be a non-empty list of unique browser, node, or tooling capabilities.");
      }
      if (Object.hasOwn(change, "contract") && !object(change.contract)) throw new TypeError("contract must be a complete package contract object.");
      if (Object.hasOwn(change, "policy")) {
        if (!object(change.policy)) throw new TypeError("policy must be a package policy object.");
        if (change.policy.enabled === false && !authoredPackage) throw new TypeError("Disabling package policy requires a separate policy review and cannot be auto-applied.");
      }
    } else if (change.kind === "configure-server") {
      assertChangeFields(change, ["kind", "application", "architecture"]);
      if (typeof change.application !== "string" || !packageIdPattern.test(change.application)) throw new TypeError("application must be a normalized application ID.");
      if (!object(change.architecture)) throw new TypeError("architecture must be a complete server architecture object.");
    } else {
      throw new TypeError(`Unsupported monorepo contract change: ${String(request.kind)}.`);
    }
  }
  validateChange();

  const context = createMonorepoPlanContext(input, operations);
  let scope;
  let summary;
  let impact;
  if (change.kind === "configure-ports-and-adapters") {
    const portChange = change;
    function planPackagePorts() {
      let scope;
      let summary;
      let impact;
      const packageId = portChange.scope.packageId;
      const packageInfo = packageFor(context, packageId);
      if (packageInfo) {
        const { pkg } = packageInfo;
        const { policy } = pkg;
        const { feature } = portChange.scope;
        const declared = feature && Object.hasOwn(policy.features ?? {}, feature);
        if (feature && !declared) context.block("package-feature-not-found", ".monoatlas/config.yaml",
          `Declare feature "${feature}" in package "${packageId}" first.`);
        if (!feature && Object.values(policy.layers).some((path) => path.includes("{feature}"))) {
          context.block("package-feature-required", ".monoatlas/config.yaml", "Choose a declared package feature in scope.feature.");
        }
        const prefix = packageInfo.root === "." ? "" : packageInfo.root + "/";
        const path = declared ? `${prefix}${packageFeatureRoot(policy.layers)}/${feature}` : packageInfo.root;
        scope = { ...portChange.scope, path };
        impact = { owners: [packageId], publicEntrypoints: packagePortEntrypoints({ ...pkg, root: packageInfo.root }) };
        const enabled = portChange.extensions["ports-and-adapters"];
        const layout = portChange.decisions["ports-and-adapters-layout"];
        if (enabled && !policy.enabled) {
          context.block("package-policy-disabled", ".monoatlas/config.yaml",
            `Enable package policy for "${packageId}" before enabling ports-and-adapters.`);
        }
        if (enabled && policy.layout !== "layered" && policy.layout !== "feature-layered") {
          context.block("package-layered-layout-required", ".monoatlas/config.yaml",
            `Set packages.${packageId}.policy.layout to "layered" or "feature-layered" before enabling ports-and-adapters.`);
        }
        // The planner target is always the private projected config. The shared
        // finish step authors it back into the original canonical or legacy form.
        const selected = feature ? declared && policy.features![feature] : policy;
        if (selected) {
          selected.portsAndAdapters = enabled;
          selected.portsAndAdaptersLayout = layout;
        }
        const { layers } = declared ? packageFeaturePolicy(policy, feature) : policy;
        context.task("classify-package-architecture", path, enabled
          ? `Place ports in ${layers.application}/ports and adapters in ${layers.infrastructure}/adapters${layout === "directional" ? ", each split into in/ and out/" : ""}. Review wiring in ${layers.composition}. The plan preserves files and imports.`
          : `Review existing ports, adapters and wiring in "${packageId}" after disabling checks. The plan preserves files and imports.`);
        context.task("verify-package-architecture", packageInfo.root,
          `Add passing and failing architecture cases for package "${packageId}" and verify its public entrypoints and consumers after the manual migration.`);
        summary = { requested: { packageId, ...(feature ? { feature } : {}), extensions: structuredClone(portChange.extensions), decisions: structuredClone(portChange.decisions) },
          migration: "manual-review-required" };
      } else {
        scope = { kind: "package", packageId, path: "" };
        impact = { owners: [packageId], publicEntrypoints: [] };
        summary = { requested: { packageId } };
      }
      return { scope, summary, impact };
    }
    ({ scope, summary, impact } = planPackagePorts());
  } else if (change.kind === "add-subpath" || change.kind === "configure-package") {
    const packageInfo = packageFor(context, change.packageId);
    if (packageInfo) {
      const { pkg } = packageInfo;
      scope = { kind: "package", packageId: change.packageId, path: packageInfo.root };
      impact = { owners: [change.packageId], publicEntrypoints: change.kind === "add-subpath" ? [`${packageInfo.root}/package.json#${change.subpath}`] : [] };
      if (change.kind === "add-subpath") {
        if (!object(pkg.contract) || !object(pkg.contract.entries)) {
          context.block("package-contract-missing", ".monoatlas/config.yaml", `Declare package "${change.packageId}" with an explicit package contract before adding a subpath.`);
        } else if (Object.hasOwn(pkg.contract.entries, change.subpath)) {
          context.block("package-subpath-exists", ".monoatlas/config.yaml", `Preserve the existing "${change.subpath}" contract entry and review this change separately.`);
        } else {
          pkg.contract.entries[change.subpath] = structuredClone(change.entry);
          addManifestSubpath(context, packageInfo, change.subpath, change.entry);
        }
        context.task("implement-package-subpath", `${packageInfo.root}/${change.entry.source}`,
          "Implement the declared subpath source and add positive and negative consumer contract tests for its public exports and capabilities.");
        context.task("integrate-package-subpath-consumers", packageInfo.root,
          "Update affected consumers to use the public subpath and verify the installed package contract across every declared host.");
        summary = { requested: { packageId: change.packageId, subpath: change.subpath, entry: structuredClone(change.entry) } };
      } else {
        if (Object.hasOwn(change, "capabilities")) pkg.capabilities = [...change.capabilities!];
        if (Object.hasOwn(change, "contract")) pkg.contract = structuredClone(change.contract);
        else if (authoredPackage && pkg.contract !== undefined) {
          throw new TypeError("Removing a package contract requires a separate policy review and cannot be auto-applied.");
        }
        const packageChange = change;
        function updatePackagePolicy() {
          if (Object.hasOwn(packageChange, "policy") && packageChange.policy) {
            if (packageChange.policy.enabled === false && pkg.policy.enabled !== false) {
              throw new TypeError("Disabling package policy requires a separate policy review and cannot be auto-applied.");
            }
            for (const field of ["enforcePublicImports", "sourceEntrypoints", "allowedDependencies"] as const) {
              if (Object.hasOwn(packageChange.policy, field) && canonicalJson(packageChange.policy[field]) !== canonicalJson(pkg.policy[field])) {
                throw new TypeError(`Changing package policy ${field} requires a separate policy review and cannot be auto-applied.`);
              }
            }
            pkg.policy = mergeRecord(pkg.policy, packageChange.policy);
            // The feature map is a complete declaration. A removed feature must stay removed.
            if (packageChange.policy.features) pkg.policy.features = structuredClone(packageChange.policy.features);
            else if (authoredPackage) delete pkg.policy.features;
          }
        }
        updatePackagePolicy();
        context.task("verify-package-implementation", packageInfo.root,
          "Align package source, public imports, and consumer behavior with the requested roles, capabilities, and contract; add positive and negative contract tests.");
        context.task("integrate-package-contract", packageInfo.manifest,
          "Review affected consumers and verify the declared package contract through the installed package entrypoints.");
        const requested = structuredClone(request);
        Reflect.deleteProperty(requested, "kind");
        summary = { requested };
      }
    } else {
      scope = { kind: "package", packageId: change.packageId, path: "" };
      impact = { owners: [change.packageId], publicEntrypoints: [] };
      summary = { requested: { packageId: change.packageId } };
    }
  } else {
    const application = context.target.applications?.[change.application];
    if (!application || application.profile?.id !== "node-server") {
      context.block("server-application-not-found", ".monoatlas/config.yaml", `Application "${change.application}" must be an explicitly declared node-server application.`);
      scope = { kind: "application", application: change.application, path: "" };
      impact = { owners: [change.application], publicEntrypoints: [] };
      summary = { requested: { application: change.application, architecture: structuredClone(request.kind === "configure-server" ? request.architecture : change.architecture) } };
    } else {
      const workspace = context.target.workspaces?.[application.workspaceId];
      if (!workspace) context.block("server-workspace-missing", ".monoatlas/config.yaml", `Server application "${change.application}" has no explicit workspace declaration.`);
      const previousArchitecture = structuredClone(application.architecture) as ServerDraft;
      application.architecture = structuredClone(change.architecture);
      scope = { kind: "application", application: change.application,
        ...(application.workspaceId ? { workspaceId: application.workspaceId } : {}), path: workspace?.root ?? "" };
      impact = { owners: [change.application], publicEntrypoints: workspace ? [`${workspace.root}/package.json`] : [] };
      summary = { requested: { application: change.application, architecture: structuredClone(request.kind === "configure-server" ? request.architecture : change.architecture) } };
      const httpOptions = planHttpRuntimeOptions(context, { applicationId: change.application,
        workspace, previousArchitecture, nextArchitecture: change.architecture });
      const backgroundRuntime = planServerBackgroundRuntime(context, { applicationId: change.application,
        workspace, previousArchitecture, nextArchitecture: change.architecture });
      if (!isServerRuntimeSettingsChange(previousArchitecture, change.architecture) ||
          !httpOptions.handled && !backgroundRuntime.handled) {
        context.task("wire-server-architecture", workspace?.root ?? ".monoatlas/config.yaml",
          "Wire the server's declared layers, modules, entrypoints, and composition into source code; add positive and negative architecture fixtures and consumer-facing contract tests.");
        context.task("verify-server-integration", workspace?.root ?? ".monoatlas/config.yaml",
          "Verify runtime assembly, public application entrypoints, and integration behavior against the declared server architecture.");
      }
    }
  }

  return finishMonorepoPlan(context, { change: request, scope, summary, impact,
    limitations: [], verification: { commands: [] } });
}
