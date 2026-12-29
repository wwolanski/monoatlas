import { createRepositoryDesign, createServerArchitecture, getRepositoryModelReference, isArchitectureDefaultsConfig, isRepositoryDesign, materializeArchitecture, packageArchitecturePaths, readRepositoryConfiguration, readRepositoryDesign, renderPackageBlueprint, repositoryModelConfigSchema, serverModuleBoundaryPaths } from "@monoatlas/analyzer/architecture";

import type { RepositoryDraftProjection } from "@web/features/seed-design/domain/repository-draft.types.js";
import { addRepositoryTestingOwnerScope, applicationTestingOwnerId, packageTestingOwnerId } from "@web/features/seed-design/domain/repository-testing-system.js";
import { activeDecisions } from "@web/features/seed-design/domain/seed-configuration.js";

import type { AuthoredRepositoryConfigV4, PackageContract, RepositoryApplication, RepositoryModelConfig, RepositoryModelReference, ServerArchitectureConfig } from "@monoatlas/analyzer/architecture";

interface RepositoryNavigationEntry {
  path: string;
  label: string;
  kind: string;
  depth: number;
}

export function projectRepositoryDraft(text: string): RepositoryDraftProjection {
  try {
    const input: unknown = JSON.parse(text);
    const design = isRepositoryDesign(input);
    const config = design ? readRepositoryDesign(input) : readRepositoryConfiguration(input);
    const declaration = design && input && typeof input === "object" && "config" in input ? input.config : input;
    const authoredConfig = isArchitectureDefaultsConfig(declaration) ? declaration : undefined;
    return { config, authoredConfig, reference: getRepositoryModelReference(authoredConfig ?? config), error: null };
  } catch (error) {
    return { config: null, reference: null, error: error instanceof Error ? error.message : String(error) };
  }
}

export function repositoryNavigation(reference: RepositoryModelReference): RepositoryNavigationEntry[] {
  const entries = [{ path: ".", label: "Repository", kind: "repository", depth: 0 }];
  for (const app of reference.applications) {
    entries.push({ path: app.root, label: app.id, kind: app.profile.id, depth: 1 });
    if (app.server) {
      for (const [role, path] of Object.entries(app.paths)) {
        if (path) entries.push({ path, label: role, kind: "role", depth: 2 });
      }
    }
    const fastify = app.server?.architecture.fastify;
    if (fastify) {
      const files = new Set([fastify.entry.file, ...Object.values(fastify.modules), ...fastify.autoloadEntries.filter((path) => !/[?*{}\[\]]/.test(path)), ...fastify.routes.map((route) => route.file)]);
      for (const file of files) entries.push({ path: app.root === "." ? file : `${app.root}/${file}`, label: "Fastify entry", kind: "file", depth: 2 });
    }
    const architecture = app.server?.architecture;
    const runtimeFiles = [
      ...(architecture?.schedule ? [architecture.schedule.bootstrap.file, architecture.schedule.entry.file] : []),
      ...(architecture?.workers ? [architecture.workers.bootstrap.file, architecture.workers.entry.file,
        ...(architecture.workers.adapter.kind === "custom" ? [architecture.workers.adapter.file] : [])] : []),
    ];
    for (const file of runtimeFiles) entries.push({ path: repositoryPath(app.root, file), label: "Server runtime entry", kind: "file", depth: 2 });
    for (const unit of app.units) {
      entries.push({ path: unit.path, label: unit.id, kind: unit.kind, depth: 2 });
      if (app.server?.architecture.modules[unit.id]?.portsAndAdapters) {
        for (const [label, path] of Object.entries(serverModuleBoundaryPaths(app.server.architecture, unit.id, unit.path))
          .filter((entry): entry is [string, string] => typeof entry[1] === "string")) {
          entries.push({ path, label, kind: "role", depth: 4 });
        }
      }
      for (const [label, file] of Object.entries(app.server?.architecture.entries ?? {})) {
        entries.push({ path: `${unit.path}/${file}`, label: `${label} entry`, kind: "file", depth: 3 });
      }
      for (const [role, directory] of Object.entries(app.roles)) entries.push({ path: `${unit.path}/${directory}`, label: role, kind: "role", depth: 3 });
    }
  }
  for (const pkg of reference.packages) {
    entries.push({ path: pkg.root, label: pkg.id, kind: `package · ${pkg.contract?.kind ?? "undeclared contract"}`, depth: 1 });
    for (const [subpath, entry] of Object.entries(pkg.contract?.entries ?? {})) {
      const source = entry.source.replace(/^\.\//, "");
      entries.push({ path: pkg.root === "." ? source : `${pkg.root}/${source}`, label: `${pkg.name}${subpath === "." ? "" : subpath.slice(1)}`, kind: "file", depth: 2 });
    }
    for (const { role, path, feature } of packageArchitecturePaths(pkg.policy)) {
      const isFeature = role === "feature";
      entries.push({ path: repositoryPath(pkg.root, path), label: isFeature ? feature ?? role : role,
        kind: isFeature ? "feature" : role === "public-entry" ? "file" : "role", depth: feature && !isFeature ? 3 : 2 });
    }
  }
  for (const owner of reference.technical) entries.push({ path: owner.root, label: owner.id, kind: "technical", depth: 1 });
  for (const owner of reference.unmanaged) entries.push({ path: owner.root, label: owner.id, kind: "unmanaged", depth: 1 });
  return [...new Map(entries.map((entry) => [entry.path, entry])).values()];
}

export function addRepositoryApplication(config: RepositoryModelConfig, id: string, profile: RepositoryApplication["profile"]["id"]): RepositoryModelConfig {
  if (Object.hasOwn(config.applications, id) || Object.hasOwn(config.workspaces, id)) throw new Error(`Workspace ${id} already exists. Choose a unique identity.`);
  const root = `apps/${id}`;
  const next: RepositoryModelConfig = { ...config, workspaces: { ...config.workspaces, [id]: { root, manifest: `${root}/package.json` } },
    applications: { ...config.applications, [id]: { workspaceId: id, profile: { id: profile, version: 1 }, units: [],
      architecture: profile === "node-server" ? createServerArchitecture() : materializeArchitecture({}), testing: null, scaffolding: null, rules: {} } } };
  return addRepositoryTestingOwnerScope(next, applicationTestingOwnerId(id));
}

export function addRepositoryPackage(config: RepositoryModelConfig, id: string, kind: PackageContract["kind"],
  architectureDefaults?: AuthoredRepositoryConfigV4["defaults"]["package"]): RepositoryModelConfig {
  if (Object.hasOwn(config.packages, id) || Object.hasOwn(config.workspaces, id)) throw new Error(`Workspace ${id} already exists. Choose a unique identity.`);
  const root = `packages/${id}`;
  const blueprint = renderPackageBlueprint({ name: `@example/${id}`, blueprint: kind, distribution: "publishable", examples: false, architectureDefaults });
  const next: RepositoryModelConfig = { ...config, workspaces: { ...config.workspaces, [id]: { root, manifest: `${root}/package.json` } },
    packages: { ...config.packages, [id]: { workspaceId: id, name: `@example/${id}`, capabilities: blueprint.capabilities, contract: blueprint.contract, policy: blueprint.policy } } };
  return addRepositoryTestingOwnerScope(next, packageTestingOwnerId(id));
}

function serverWithUnits(architecture: ServerArchitectureConfig, units: string[]): ServerArchitectureConfig {
  const modules = Object.fromEntries(units.map((id) => [id, architecture.modules[id] ?? { portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const }]));
  const removed = Object.keys(architecture.modules).filter((id) => !units.includes(id));
  const removedPaths = removed.map((id) => `${architecture.directories.units}/${id}/`);
  const stillOwned = (file: string): boolean => !removedPaths.some((prefix) => file.startsWith(prefix));
  const next = { ...architecture, modules };
  const fastify = architecture.fastify;
  if (fastify) {
    const moduleGlob = `${architecture.directories.units}/*/register-http.ts`;
    const autoloadEntries = fastify.autoloadEntries.filter((path) => stillOwned(path) && (units.length > 0 || path !== moduleGlob));
    if (fastify.registration === "autoload" && !Object.keys(architecture.modules).length && units.length && !autoloadEntries.includes(moduleGlob)) autoloadEntries.push(moduleGlob);
    next.fastify = { ...fastify, autoloadEntries,
      modules: Object.fromEntries(units.filter((id) => fastify.modules[id]).map((id) => [id, fastify.modules[id]])),
      routes: fastify.routes.filter(({ file }) => stillOwned(file)),
    };
  }
  if (architecture.schedule) next.schedule = { ...architecture.schedule,
    jobs: architecture.schedule.jobs.filter(({ handler }) => units.includes(handler.module)) };
  if (architecture.workers) next.workers = { ...architecture.workers,
    consumers: architecture.workers.consumers.filter(({ handler }) => units.includes(handler.module)) };
  return next;
}

function repositoryPath(root: string, file: string): string {
  return root === "." ? file : `${root}/${file}`;
}

export function updateRepositoryUnits(config: RepositoryModelConfig, applicationId: string, units: string[]): RepositoryModelConfig {
  const app = config.applications[applicationId];
  if (!app) throw new Error("Select a declared application.");
  const architecture = app.architecture;
  if (architecture?.profile === "module-layered" && config.system) {
    const root = config.workspaces[app.workspaceId].root;
    for (const id of app.units.filter((unit) => !units.includes(unit))) {
      const prefix = `${root === "." ? "" : root + "/"}${architecture.directories.units}/${id}/`;
      const linked = Object.entries(config.system.operations).filter(([, operation]) => operation.owner === applicationId && operation.source.startsWith(prefix));
      if (linked.length) throw new Error(`Module ${id} implements ${linked.map(([name]) => name).join(", ")}. Move or remove these operations in System API contracts before removing the module.`);
    }
  }
  const nextArchitecture = architecture?.profile === "module-layered" ? serverWithUnits(architecture, units)
    : materializeArchitecture(architecture, { featureNames: units });
  // Removed feature records must leave the explicit contract as well.
  const normalized = nextArchitecture?.profile === "feature-layered" ? { ...nextArchitecture, features: Object.fromEntries(Object.entries(nextArchitecture.features).filter(([id]) => units.includes(id))) } : nextArchitecture;
  return { ...config, applications: { ...config.applications, [applicationId]: { ...app, units, architecture: normalized } } };
}

export function updateRepositoryChoice(config: RepositoryModelConfig, applicationId: string, unitId: string | null, collection: "decisions" | "extensions" | "presets", id: string, value: unknown): RepositoryModelConfig {
  const app = config.applications[applicationId];
  if (!app || app.architecture?.profile !== "feature-layered") throw new Error("Select a React architecture choice.");
  const previous = app.architecture;
  const feature = unitId ? previous.features[unitId] : undefined;
  const current = feature ?? previous;
  const choices = collection === "presets" ? feature?.presets : current[collection];
  const change = { [collection]: { ...choices, [id]: value } };
  if (collection === "extensions" && value === false) {
    // Persist inactive choices explicitly, including feature overrides of a global decision.
    const active = activeDecisions(current.decisions, { ...previous.extensions, ...feature?.extensions, [id]: false });
    change.decisions = Object.fromEntries(Object.keys(current.decisions).map((key) => [key, active[key] ?? null]));
  }
  const architecture = unitId ? { ...previous, features: { ...previous.features, [unitId]: { ...previous.features[unitId], ...change } } }
    : collection === "presets" ? previous : { ...previous, ...change };
  return { ...config, applications: { ...config.applications, [applicationId]: { ...app, architecture: materializeArchitecture(architecture, { featureNames: app.units }) } } };
}

/** Options come from the public configuration schema, rather than a UI-owned catalog. */
export function repositoryPackageKinds(): PackageContract["kind"][] {
  const schema = repositoryModelConfigSchema as { properties: { packages: { additionalProperties: { properties: { contract: { properties: { kind: { enum: PackageContract["kind"][] } } } } } } } };
  return [...schema.properties.packages.additionalProperties.properties.contract.properties.kind.enum];
}

export function exportRepositoryJson(config: RepositoryModelConfig | AuthoredRepositoryConfigV4): string { return JSON.stringify(createRepositoryDesign(config), null, 2); }
