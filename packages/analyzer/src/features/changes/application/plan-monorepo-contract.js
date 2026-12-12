import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { ownerArchitectureSchemas, projectOwnerArchitecture, projectPackageArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import {
  assertChangeFields,
  assertRepositoryPath,
  createMonorepoPlanContext,
  finishMonorepoPlan,
} from "#src/features/changes/application/monorepo-plan.js";
import { planHttpRuntimeOptions } from "#src/features/changes/application/plan-http-runtime-options.js";
import { isServerRuntimeSettingsChange, planServerBackgroundRuntime } from "#src/features/changes/application/plan-server-background-runtime.js";

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const packageIdPattern = /^[a-z][a-z0-9-]*$/;
const subpathPattern = /^\.\/[A-Za-z0-9_./-]+$/;

function mergeRecord(current, proposed) {
  const merged = structuredClone(current);
  for (const [key, value] of Object.entries(proposed)) {
    merged[key] = object(value) && object(merged[key]) ? mergeRecord(merged[key], value) : structuredClone(value);
  }
  return merged;
}

function packageFor(context, packageId) {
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
  return { pkg, root: workspace.root, manifest: workspace.manifest };
}

function assertPackageEntry(entry) {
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

function exportTargets(source, distribution, rootExport) {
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

function addManifestSubpath(context, packageInfo, subpath, entry) {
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
  let manifest;
  try { manifest = JSON.parse(context.read(packageInfo.manifest)); }
  catch (error) {
    context.block("package-manifest-invalid", packageInfo.manifest, `Repair the package manifest before adding an export: ${error.message}`);
    return;
  }
  if (!object(manifest.exports)) {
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

function projectChangeRequest(request) {
  if (request.kind === "configure-server" && object(request.architecture) && Object.hasOwn(request.architecture, "extensions")) {
    const issues = validateDeclarations(ownerArchitectureSchemas["node-server"], request.architecture, "architecture");
    if (issues.length) throw new TypeError(`${issues[0].field}: ${issues[0].message}`);
    return { ...request, architecture: projectOwnerArchitecture("node-server", request.architecture).architecture };
  }
  if (request.kind === "configure-package" && Object.hasOwn(request, "architecture")) {
    assertChangeFields(request, ["kind", "packageId", "capabilities", "architecture"], ["kind", "packageId", "architecture"]);
    const { architecture, ...change } = request;
    const issues = validateDeclarations(ownerArchitectureSchemas.package, architecture, "architecture");
    if (issues.length) throw new TypeError(`${issues[0].field}: ${issues[0].message}`);
    return { ...change, ...projectPackageArchitecture(architecture) };
  }
  return request;
}

/** Plan explicit package API, package policy/capability, and server architecture changes. */
export function planMonorepoContract(input, operations) {
  const request = input?.change;
  if (!object(request)) throw new TypeError("A change must be an object.");
  const change = projectChangeRequest(request);
  const authoredPackage = request.kind === "configure-package" && Object.hasOwn(request, "architecture");
  if (change.kind === "add-subpath") {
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
    throw new TypeError(`Unsupported monorepo contract change: ${String(change.kind)}.`);
  }

  const context = createMonorepoPlanContext(input, operations);
  let scope;
  let summary;
  let impact;
  if (change.kind === "add-subpath" || change.kind === "configure-package") {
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
        if (Object.hasOwn(change, "capabilities")) pkg.capabilities = [...change.capabilities];
        if (Object.hasOwn(change, "contract")) pkg.contract = structuredClone(change.contract);
        else if (authoredPackage && pkg.contract !== undefined) {
          throw new TypeError("Removing a package contract requires a separate policy review and cannot be auto-applied.");
        }
        if (Object.hasOwn(change, "policy")) {
          if (change.policy.enabled === false && pkg.policy.enabled !== false) {
            throw new TypeError("Disabling package policy requires a separate policy review and cannot be auto-applied.");
          }
          for (const field of ["enforcePublicImports", "typeLocality", "sourceEntrypoints", "allowedDependencies"]) {
            if (Object.hasOwn(change.policy, field) && canonicalJson(change.policy[field]) !== canonicalJson(pkg.policy[field])) {
              throw new TypeError(`Changing package policy ${field} requires a separate policy review and cannot be auto-applied.`);
            }
          }
          pkg.policy = mergeRecord(pkg.policy, change.policy);
        }
        context.task("verify-package-implementation", packageInfo.root,
          "Align package source, public imports, and consumer behavior with the requested roles, capabilities, and contract; add positive and negative contract tests.");
        context.task("integrate-package-contract", packageInfo.manifest,
          "Review affected consumers and verify the declared package contract through the installed package entrypoints.");
        const requested = structuredClone(request);
        delete requested.kind;
        summary = { requested };
      }
    } else {
      scope = { kind: "package", packageId: change.packageId };
      impact = { owners: [change.packageId], publicEntrypoints: [] };
      summary = { requested: { packageId: change.packageId } };
    }
  } else {
    const application = context.target.applications?.[change.application];
    if (!application || application.profile?.id !== "node-server") {
      context.block("server-application-not-found", ".monoatlas/config.yaml", `Application "${change.application}" must be an explicitly declared node-server application.`);
      scope = { kind: "application", application: change.application };
      impact = { owners: [change.application], publicEntrypoints: [] };
      summary = { requested: { application: change.application, architecture: structuredClone(request.architecture) } };
    } else {
      const workspace = context.target.workspaces?.[application.workspaceId];
      if (!workspace) context.block("server-workspace-missing", ".monoatlas/config.yaml", `Server application "${change.application}" has no explicit workspace declaration.`);
      const previousArchitecture = structuredClone(application.architecture);
      application.architecture = structuredClone(change.architecture);
      scope = { kind: "application", application: change.application,
        ...(application.workspaceId ? { workspaceId: application.workspaceId } : {}), ...(workspace ? { path: workspace.root } : {}) };
      impact = { owners: [change.application], publicEntrypoints: workspace ? [`${workspace.root}/package.json`] : [] };
      summary = { requested: { application: change.application, architecture: structuredClone(request.architecture) } };
      const httpOptions = planHttpRuntimeOptions(context, { applicationId: change.application, application,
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
