import {
  getDisabledHttpRuntimeOptions, normalizeServerSeedDesign, readRepositoryConfiguration,
} from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { isJsonObject, jsonObject } from "#src/features/changes/application/json-document.js";
import { createMonorepoPlanContext, finishMonorepoPlan } from "#src/features/changes/application/monorepo-plan.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import type {
  ChangeInput, PlanningServices, RepositoryDraft, SeedFile, ServerDraft,
} from "#src/features/changes/application/planning-services.types.js";
import { addTestingOwnerScope } from "#src/features/changes/application/testing-owner-scope.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";

type Design = ReturnType<typeof normalizeServerSeedDesign>;
type ServerChange = { kind: "add-server"; name: string; design: Design };
type ModuleChange = { kind: "add-module"; application: string; unit: string; starters: boolean };

const configPath = ".monoatlas/config.yaml";
const packageNamePattern = /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/;
const applicationIdPattern = /^[a-z][a-z0-9-]*$/;
const inside = (parent: string, target: string) => target === parent || target.startsWith(`${parent}/`);
const defaultPackageName = (applicationId: string) => `@monoatlas/${applicationId}`;

function closedRecord(value: unknown, label: string, keys: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !keys.includes(key) || !descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(`Unknown or unsupported ${label} field "${String(key)}".`);
    }
  }
  for (const key of keys) if (!Object.hasOwn(value, key)) throw new TypeError(`${label} requires "${key}".`);
}

function validateRequest(change: ServerChange | ModuleChange): ServerChange | ModuleChange {
  if (!change || typeof change !== "object") throw new TypeError("A monorepo addition change is required.");
  if (change.kind === "add-server") {
    closedRecord(change, "add-server change", ["kind", "design", "name"]);
    const design = normalizeServerSeedDesign(change.design);
    if (typeof change.name !== "string" || !packageNamePattern.test(change.name)) {
      throw new TypeError("name must be a valid npm package name.");
    }
    return { kind: change.kind, design, name: change.name };
  }
  if (change.kind === "add-module") {
    closedRecord(change, "add-module change", ["kind", "application", "unit", "starters"]);
    if (typeof change.application !== "string" || !applicationIdPattern.test(change.application)) {
      throw new TypeError("application must be a lowercase kebab-case application ID.");
    }
    if (typeof change.unit !== "string") throw new TypeError("unit must be a server module ID.");
    if (typeof change.starters !== "boolean") throw new TypeError("starters must be a boolean.");
    return { ...change };
  }
  throw new TypeError('Monorepo additions support only "add-server" and "add-module" changes.');
}

function addUnique<T>(array: T[], value: T) {
  if (!Array.isArray(array)) throw new TypeError("The explicit monorepo tooling list must be an array.");
  if (!array.includes(value)) array.push(value);
}

function addServerTooling(context: PlanContext, root: string) {
  const tooling = context.target.tooling;
  const tsconfig = `${root}/tsconfig.json`;
  addUnique(tooling.typescript.projects, tsconfig);
  addUnique(tooling.tools.typecheck.projects, tsconfig);
  addUnique(tooling.typescript.manifest, `${root}/src/**/*.ts`);
  addUnique(tooling.typescript.manifest, `${root}/tests/**/*.ts`);
  const testsRoot = `${root}/tests`;
  if (!Array.isArray(tooling.testing.roots)) throw new TypeError("The explicit monorepo test roots must be an array.");
  if (!tooling.testing.roots.some((entry) => entry.path === testsRoot)) {
    tooling.testing.roots.push({ path: testsRoot, ownership: "external" });
  }
}

function addRootScripts(source: string, packageName: string, applicationId: string, usePnpm: boolean) {
  const manifest = jsonObject(source, "Root package.json");
  const command = (script: string) => usePnpm
    ? `pnpm --filter ${packageName} run ${script}`
    : `npm run ${script} --workspace ${packageName}`;
  const requested = {
    [`build:${applicationId}`]: command("build"),
    [`test:${applicationId}`]: command("test"),
  };
  if (manifest.scripts === undefined) manifest.scripts = {};
  if (!isJsonObject(manifest.scripts)) {
    return { contents: source, conflicts: Object.keys(requested) };
  }
  const conflicts = [];
  let changed = false;
  for (const [name, value] of Object.entries(requested)) {
    if (Object.hasOwn(manifest.scripts, name)) {
      if (manifest.scripts[name] !== value) conflicts.push(name);
    } else {
      manifest.scripts[name] = value;
      changed = true;
    }
  }
  return { contents: changed ? `${JSON.stringify(manifest, null, 2)}\n` : source, conflicts };
}

function updateNpmWorkspace(context: PlanContext, operations: PlanningServices, root: string, useNpm: boolean) {
  const state = context.observe("package.json");
  if (state.kind !== "file") {
    context.block("root-manifest-unavailable", "package.json", `Root package.json must be a regular file; it is ${state.kind}.`);
    return { source: null };
  }
  let source = context.read("package.json");
  if (useNpm) {
    try {
      const result = operations.addNpmWorkspaceTarget(source, root);
      if (result.excluded) context.block("workspace-excluded", root, "The root npm workspace patterns exclude the requested server path.");
      source = result.contents;
    } catch (error) {
      context.block("workspace-manifest-invalid", "package.json", (error instanceof Error ? error.message : String(error)));
    }
  }
  return { source };
}

function addServerWorkspaceIntegration(context: PlanContext, operations: PlanningServices, design: Design, name: string, generatedKnip: Record<string, unknown>) {
  const pnpmState = context.observe("pnpm-workspace.yaml");
  const usePnpm = pnpmState.kind === "file";
  if (usePnpm) {
    try {
      const before = context.read("pnpm-workspace.yaml");
      const result = operations.addPnpmWorkspaceTarget(before, design.root);
      if (result.excluded) context.block("workspace-excluded", design.root, "The pnpm workspace patterns exclude the requested server path.");
      else if (result.changed) context.update("pnpm-workspace.yaml", result.contents, "monorepo-workspace");
    } catch (error) {
      context.block("workspace-manifest-invalid", "pnpm-workspace.yaml", (error instanceof Error ? error.message : String(error)));
    }
  }

  const rootManifest = updateNpmWorkspace(context, operations, design.root, !usePnpm);
  if (rootManifest.source !== null) {
    const scripts = addRootScripts(rootManifest.source, name, design.applicationId, usePnpm);
    for (const script of scripts.conflicts) {
      context.block("root-script-conflict", `package.json:scripts.${script}`, `Preserve the existing root script ${script} and resolve its command before planning.`);
    }
    if (scripts.contents !== context.read("package.json")) context.update("package.json", scripts.contents, "monorepo-workspace");
  }

  const tsconfigState = context.observe("tsconfig.json");
  if (tsconfigState.kind !== "file") {
    context.block("typescript-config-unavailable", "tsconfig.json", `Root tsconfig.json must be a regular file; it is ${tsconfigState.kind}.`);
  } else {
    try {
      const before = context.read("tsconfig.json");
      const result = operations.addTypeScriptReference(before, "tsconfig.json", design.root, context.root);
      if (result.changed) context.update("tsconfig.json", result.contents, "monorepo-typescript-reference");
    } catch (error) {
      context.block("typescript-reference-review", "tsconfig.json", `Add the server project reference manually after resolving the TypeScript configuration: ${(error instanceof Error ? error.message : String(error))}`);
    }
  }

  const knipPath = context.target.tooling.tools.knip?.config;
  const generatedWorkspace = isJsonObject(generatedKnip.workspaces) ? generatedKnip.workspaces[design.root] : undefined;
  if (typeof knipPath !== "string" || !generatedWorkspace) {
    context.task("configure-server-knip", typeof knipPath === "string" ? knipPath : ".monoatlas/knip.json",
      "Add the server bootstrap, tests and source files to the repository Knip workspace configuration.");
    return;
  }
  const knipState = context.observe(knipPath);
  if (knipState.kind !== "file") {
    context.block("knip-config-unavailable", knipPath, `The configured Knip file must be a regular file; it is ${knipState.kind}.`);
    return;
  }
  try {
    const knip = jsonObject(context.read(knipPath), knipPath);
    if (!isJsonObject(knip.workspaces)) {
      context.block("knip-config-shape", knipPath, "The configured Knip file must declare a workspaces object before adding a server.");
    } else if (Object.hasOwn(knip.workspaces, design.root)) {
      context.block("knip-workspace-conflict", knipPath, `Knip already declares workspace ${design.root}; preserve its settings and merge the generated server entries manually.`);
    } else {
      knip.workspaces[design.root] = generatedWorkspace;
      context.update(knipPath, `${JSON.stringify(knip, null, 2)}\n`, "monorepo-knip-workspace");
    }
  } catch (error) {
    context.block("knip-config-invalid", knipPath, (error instanceof Error ? error.message : String(error)));
  }
}

function checkServerCollisions(context: PlanContext, design: Design, name: string) {
  const parsed = context.parsed;
  const id = design.applicationId;
  if (Object.hasOwn(parsed.applications, id)) context.block("application-id-exists", `applications.${id}`, "Preserve the declared application and choose an unused application ID.");
  if (Object.hasOwn(parsed.workspaces, id)) context.block("workspace-id-exists", `workspaces.${id}`, "Preserve the declared workspace and choose an unused workspace ID.");
  for (const [workspaceId, workspace] of Object.entries(parsed.workspaces)) {
    if (workspace.root === design.root || inside(workspace.root, design.root) || inside(design.root, workspace.root)) {
      context.block("workspace-root-conflict", design.root, `The requested server root overlaps workspace ${workspaceId} at ${workspace.root}.`);
    }
    if (!workspace.manifest) continue;
    const state = context.observe(workspace.manifest);
    if (state.kind === "file") {
      try {
        const manifest = jsonObject(context.read(workspace.manifest), workspace.manifest);
        if (manifest.name === name) context.block("package-name-exists", workspace.manifest, `Package name ${name} is already used by workspace ${workspaceId}.`);
      } catch (error) {
        context.block("workspace-manifest-invalid", workspace.manifest, (error instanceof Error ? error.message : String(error)));
      }
    }
  }
  for (const [packageId, pkg] of Object.entries(parsed.packages)) {
    if (pkg.name === name) context.block("package-name-exists", `packages.${packageId}.name`, `Package name ${name} is already declared.`);
  }
  const rootManifestState = context.observe("package.json");
  if (rootManifestState.kind === "file") {
    try {
      const manifest = jsonObject(context.read("package.json"), "package.json");
      if (manifest.name === name) context.block("package-name-exists", "package.json", `Package name ${name} is already used by the repository root.`);
    } catch (error) {
      context.block("root-manifest-invalid", "package.json", (error instanceof Error ? error.message : String(error)));
    }
  }
}

function planServer(context: PlanContext, change: ServerChange, operations: PlanningServices) {
  const { design, name } = change;
  if (typeof operations.createServerSeedProject !== "function") throw new TypeError("add-server requires the server seed project renderer.");
  const project = operations.createServerSeedProject(design);
  const configEntry = project.entries.find((entry) => entry.path === configPath && entry.kind === "file");
  const knipEntry = project.entries.find((entry) => entry.path === ".monoatlas/knip.json" && entry.kind === "file");
  if (!configEntry || !knipEntry) throw new TypeError("The server seed renderer must include its complete config and Knip workspace declarations.");
  const generatedConfig = readRepositoryConfiguration(jsonObject(configEntry.content!, configPath)) as RepositoryDraft;
  const generatedApplication = generatedConfig.applications[design.applicationId];
  if (!generatedApplication) throw new TypeError("The server seed renderer must declare the requested application.");
  const generatedKnip = jsonObject(knipEntry.content!, ".monoatlas/knip.json");
  checkServerCollisions(context, design, name);
  const rootState = context.observe(design.root);
  if (rootState.kind !== "missing") {
    context.block(rootState.kind === "symlink" ? "symlink-target" : "server-root-collision", design.root,
      `The requested server root is ${rootState.kind}; preserve existing files and choose an unused root.`);
  }
  if (context.blockers.length) {
    return finishMonorepoPlan(context, {
      change,
      scope: { kind: "application", application: design.applicationId, module: null, path: design.root },
      summary: { kind: "add-server", application: design.applicationId, name, root: design.root, units: generatedApplication.units },
    });
  }

  if (!Object.hasOwn(context.target.workspaces, design.applicationId)) {
    context.target.workspaces[design.applicationId] = structuredClone(generatedConfig.workspaces[design.applicationId]);
  }
  if (!Object.hasOwn(context.target.applications, design.applicationId)) {
    context.target.applications[design.applicationId] = structuredClone(generatedApplication);
  }
  addTestingOwnerScope(context.target, { owner: `application:${design.applicationId}`,
    generatedSystem: generatedConfig.testingSystem });
  addServerTooling(context, design.root);
  addServerWorkspaceIntegration(context, operations, design, name, generatedKnip);

  const oldName = defaultPackageName(design.applicationId);
  for (const entry of project.entries) {
    if (entry.kind === "directory") {
      if (entry.path === design.root || entry.path.startsWith(`${design.root}/`)) context.mkdir(entry.path);
      continue;
    }
    if (entry.kind !== "file" || entry.path === "package.json" || entry.path === configPath || entry.path === ".monoatlas/knip.json") continue;
    let contents = entry.content!.replaceAll(oldName, name);
    if (entry.path === `${design.root}/package.json`) {
      const manifest = jsonObject(contents, entry.path);
      manifest.name = name;
      contents = `${JSON.stringify(manifest, null, 2)}\n`;
    } else if (entry.path === `${design.root}/tsconfig.json`) {
      const tsconfig = jsonObject(contents, entry.path);
      tsconfig.compilerOptions ??= {};
      if (!isJsonObject(tsconfig.compilerOptions)) throw new TypeError(`${entry.path} compilerOptions must be an object.`);
      tsconfig.compilerOptions.composite = true;
      contents = `${JSON.stringify(tsconfig, null, 2)}\n`;
    }
    if (entry.path.startsWith(`${design.root}/`)) context.create(entry.path, contents, "server-seed");
  }
  return finishMonorepoPlan(context, {
    change,
    scope: { kind: "application", application: design.applicationId, module: null, path: design.root },
    summary: { kind: "add-server", application: design.applicationId, name, root: design.root, units: generatedApplication.units },
  });
}

function remapModuleEntry(entry: SeedFile, defaultBase: string, targetBase: string, architecture: ServerDraft) {
  if (entry.path !== defaultBase && !entry.path.startsWith(`${defaultBase}/`)) return null;
  const suffix = entry.path.slice(defaultBase.length).replace(/^\//, "");
  const parts = suffix ? suffix.split("/") : [];
  if (parts[0] === "index.ts") parts[0] = architecture.entries.public;
  else if (parts[0] && Object.hasOwn(architecture.layers, parts[0])) {
    parts[0] = architecture.layers[parts[0] as keyof typeof architecture.layers];
  }
  const relative = parts.join("/");
  const targetPath = relative ? `${targetBase}/${relative}` : targetBase;
  let contents = entry.content;
  if (entry.kind === "file" && suffix === "register-http.ts") {
    contents = contents!.replace("./composition/fastify-plugin.ts", `./${architecture.layers.composition}/fastify-plugin.ts`);
  }
  return { ...entry, path: targetPath, content: contents };
}

function planModule(context: PlanContext, change: ModuleChange, operations: PlanningServices) {
  const application = context.target.applications?.[change.application];
  const workspace = context.parsed.workspaces?.[application?.workspaceId];
  if (!application || !workspace) {
    context.block("application-unknown", `applications.${change.application}`, "Choose an application declared in the explicit repository configuration.");
    return finishMonorepoPlan(context, {
      change,
      scope: { kind: "application", application: change.application, module: change.unit, path: "" },
      summary: { kind: "add-module", application: change.application, unit: change.unit, starters: change.starters },
    });
  }
  if (application.profile?.id !== "node-server" || application.architecture?.profile !== "module-layered") {
    context.block("application-not-server", `applications.${change.application}`, "add-module requires an application with the declared Node server architecture.");
    return finishMonorepoPlan(context, {
      change,
      scope: { kind: "application", application: change.application, module: change.unit, path: workspace.root },
      summary: { kind: "add-module", application: change.application, unit: change.unit, starters: change.starters },
    });
  }
  const design = normalizeServerSeedDesign({
    apiVersion: "monoatlas.server-seed-design/v1",
    applicationId: change.application,
    root: workspace.root === "." ? "server" : workspace.root,
    units: [change.unit],
    starters: change.starters,
    example: false,
    http: Boolean(application.architecture.fastify),
    httpOptions: structuredClone(application.architecture.fastify?.options ?? {
      ...getDisabledHttpRuntimeOptions(), openapiExport: { artifact: "dist/openapi.json" },
    }),
    schedule: false,
    workers: false,
    registration: application.architecture.fastify?.registration ?? "explicit",
  });
  if (application.units.includes(change.unit)) context.block("module-exists", `applications.${change.application}.units`, `Module ${change.unit} is already declared; preserve its files and choose an unused module ID.`);
  if (Object.hasOwn(application.architecture.modules, change.unit)) context.block("module-architecture-exists", `applications.${change.application}.architecture.modules.${change.unit}`, "Preserve the existing module architecture declaration and resolve its ownership before planning.");
  const { architecture } = application;
  const modulePath = `${architecture.directories.units}/${change.unit}`;
  const targetRoot = workspace.root === "." ? modulePath : `${workspace.root}/${modulePath}`;
  const rootState = context.observe(targetRoot);
  if (rootState.kind !== "missing") {
    context.block(rootState.kind === "symlink" ? "symlink-target" : "module-path-collision", targetRoot,
      `The new module path is ${rootState.kind}; preserve existing files and choose another module ID.`);
  }
  if (context.blockers.length) {
    return finishMonorepoPlan(context, {
      change,
      scope: { kind: "application", application: change.application, module: change.unit, path: targetRoot },
      summary: { kind: "add-module", application: change.application, unit: change.unit, root: workspace.root, starters: change.starters },
    });
  }

  const generated = operations.createServerSeedProject(design);
  const generatedArchitecture = generated.architecture;
  const moduleDeclaration = generatedArchitecture.modules[change.unit];
  const moduleEntry = generatedArchitecture.fastify?.modules?.[change.unit];
  if (!moduleDeclaration || application.architecture.fastify && !moduleEntry) throw new TypeError("The server seed renderer did not return the requested module contract.");

  application.units = [...new Set([...application.units, change.unit])].sort();
  architecture.modules[change.unit] = structuredClone(moduleDeclaration);
  const { fastify } = architecture;
  if (fastify) {
    const registrationFile = `${modulePath}/register-http.ts`;
    fastify.modules[change.unit] = registrationFile;
    if (fastify.registration === "autoload" && !fastify.autoloadEntries.some((glob) => matchesPathGlob(registrationFile, glob))) {
      fastify.autoloadEntries.push(registrationFile);
    }
  }

  const generatedModule = `${design.root}/${generatedArchitecture.directories.units}/${change.unit}`;
  const entries = generated.entries.map((entry) => remapModuleEntry(entry, generatedModule, targetRoot, architecture)).filter((entry) => !!entry)
    .sort((left, right) => left.path.split("/").length - right.path.split("/").length || left.path.localeCompare(right.path));
  for (const entry of entries) {
    if (entry.kind === "directory") context.mkdir(entry.path);
    else context.create(entry.path, entry.content!, "server-seed-module");
  }
  if (fastify) {
    const { entry, registration } = fastify;
    const wiringPath = workspace.root === "." ? entry.file : `${workspace.root}/${entry.file}`;
    const message = registration === "autoload"
      ? `Verify that the autoload registration reached from this factory discovers ${change.unit}/register-http.ts.`
      : `Register ${change.unit}/register-http.ts in the application assembly reached from this factory.`;
    context.task("wire-server-module", wiringPath, message);
  }

  return finishMonorepoPlan(context, {
    change,
    scope: { kind: "application", application: change.application, module: change.unit, path: targetRoot },
    summary: { kind: "add-module", application: change.application, unit: change.unit, root: workspace.root, starters: change.starters },
  });
}

/** Plan a server workspace or a module addition inside an existing server application. */
export function planMonorepoAddition(input: ChangeInput, operations: PlanningServices): ChangePlan {
  const change = validateRequest(input.change as ServerChange | ModuleChange);
  const context = createMonorepoPlanContext({ root: input.root, change: input.change }, operations);
  return change.kind === "add-server"
    ? planServer(context, change, operations)
    : planModule(context, change, operations);
}
