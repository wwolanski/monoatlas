/*
 * @scenario-id monoatlas-analyzer-architecture-defaults
 * @targets package:analyzer
 * @scenario reads historical owner layouts and preserves explicit feature exceptions
 * @flow Write independent repository configurations → read and inspect them → change the feature template.
 * @expect Historical declarations retain their behavior and v4 propagates changes to inheriting units.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

import { checkOperationContracts } from "#src/features/analysis/application/check-operation-contracts.js";
import { createOperationCollector } from "#src/features/analysis/infrastructure/operation-contracts/collect.js";
import { renderConfigurationLayout } from "#src/features/configuration/domain/configuration-layout.js";
import { configurationSourceAt } from "#src/features/configuration/domain/configuration-source.js";
import { inspectConfigurationLayoutWith, migrateConfigurationLayoutWith } from "#src/features/configuration/infrastructure/files/configuration-layout.js";
import { loadConfig, loadConfigurationFiles, migrateConfigurationV4, patchConfigurationFiles, readConfigurationFiles } from "#src/features/configuration/node.js";
import { workspaceInputFingerprint } from "#src/features/repository/workspace.js";
import { analyzeRepository, applyRepositoryChangePlan, inspectRepositoryPath } from "@monoatlas/analyzer";
import {
  authorRepositoryConfiguration, createRepositoryDesign, createServerHttp, editRepositoryArchitectureChoice, expandArchitectureDefaults, inspectRepositoryModelPath,
  readRepositoryConfiguration, readRepositoryDesign, resolveConfigurationChoices, resolveRepositoryModel, validateRepositoryModelConfig,
} from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

import type { AuthoredClientArchitecture, AuthoredRepositoryConfigV4, ConfigurationResolution } from "@monoatlas/analyzer/architecture";

const clientPath = "apps/storefront/src/features/catalog/ui/Catalog.tsx";
const localState = "ui-local-state";

function baseline() {
  const config = repositoryModelConfig({
    apps: [
      { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["catalog", "online"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
    ],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders", "audit"] }],
  });
  const api = config.applications.api.architecture;
  Object.assign(api, { fastify: createServerHttp(api) });
  Object.assign(config.packages.domain.policy, {
    layout: "feature-layered",
    layers: Object.fromEntries(Object.keys(config.packages.domain.policy.layers).map((layer) => [layer, `src/features/{feature}/${layer}`])),
    features: { orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" } },
  });
  const authored = authorRepositoryConfiguration(config);
  const client = authored.applications.storefront.architecture as AuthoredClientArchitecture;
  Object.assign(client.decisions, { [localState]: "components-and-hooks" });
  for (const feature of Object.values(client.features)) Object.assign(feature.decisions, { [localState]: "components-and-hooks" });
  return authored;
}

test.each(["inline applications", "package index"])("P01 reads and inspects historical v3 with %s", (layout) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-architecture-defaults-"));
  try {
    const authored = baseline();
    const files = renderConfigurationLayout(authored);
    const client = authored.applications.storefront.architecture as AuthoredClientArchitecture;
    if (layout === "inline applications") {
      const feature = JSON.stringify(client.features.catalog);
      // A standalone flow map lets the YAML parser expand a local alias.
      const ownerYaml = `workspaceId: storefront\nprofile: {id: react-client, version: 1}\ntesting: null\nscaffolding: null\nrules: {}\narchitecture:\n${Object.entries(client)
        .filter(([key]) => key !== "features").map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`).join("\n")}\n  features:\n    catalog: &feature ${feature}\n    online: *feature\n`;
      files[".monoatlas/config/applications/storefront.yaml"] = ownerYaml;
      files[".monoatlas/config.yaml"] = files[".monoatlas/config.yaml"].replace("applications: !include config/applications.yaml",
        `applications:\n  storefront: !include config/applications/storefront.yaml\n  admin: ${JSON.stringify(authored.applications.admin)}\n  api: ${JSON.stringify(authored.applications.api)}`);
      delete files[".monoatlas/config/applications.yaml"];
    } else {
      files[".monoatlas/config/packages.yaml"] = Object.keys(authored.packages)
        .map((id) => `${id}: !include config/packages/${id}.yaml\n`).join("");
      for (const [id, owner] of Object.entries(authored.packages)) files[`.monoatlas/config/packages/${id}.yaml`] = JSON.stringify(owner);
    }
    for (const [file, source] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), source);
    }
    const loaded = loadConfigurationFiles(root);
    expect([...loaded.files.keys()].sort()).toEqual(Object.keys(files).sort());
    expect(validateRepositoryModelConfig(loaded.parsed)).toEqual([]);
    expect(readRepositoryConfiguration(loaded.parsed)).toEqual(readRepositoryConfiguration(authored));
    expect(resolveRepositoryModel(loaded.parsed)).toEqual(resolveRepositoryModel(authored));
    expect(inspectRepositoryModelPath(loaded.parsed, clientPath)).toEqual(inspectRepositoryModelPath(authored, clientPath));
    expect(inspectConfigurationLayoutWith(loadConfigurationFiles, root).ok).toBe(layout === "package index");
    const plan = migrateConfigurationLayoutWith(loadConfigurationFiles, root);
    expect(plan.writes.map(({ path: file }) => file)).toEqual(layout === "inline applications"
      ? [".monoatlas/config/applications.yaml", ".monoatlas/config.yaml"] : []);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toEqual(files[".monoatlas/config.yaml"]);
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("P02 v3 keeps full entries and rejects empty feature declarations", () => {
  const authored = baseline();
  const client = authored.applications.storefront.architecture as AuthoredClientArchitecture;
  Object.assign(client.decisions, { [localState]: "components" });
  const loaded = readRepositoryConfiguration(authored);
  expect(loaded.applications.storefront.architecture).toMatchObject({ features: {
    catalog: { decisions: { [localState]: "components-and-hooks" } },
    online: { decisions: { [localState]: "components-and-hooks" } },
  } });
  Object.assign(client, { features: { catalog: {}, online: {} } });
  expect(validateRepositoryModelConfig(authored).map(({ field }) => field)).toEqual([
    "applications.storefront.architecture.features.catalog.decisions",
    "applications.storefront.architecture.features.catalog.extensions",
    "applications.storefront.architecture.features.catalog.presets",
    "applications.storefront.architecture.features.online.decisions",
    "applications.storefront.architecture.features.online.extensions",
    "applications.storefront.architecture.features.online.presets",
  ]);
});

function withDefaults() {
  const authored = baseline();
  const client = authored.applications.storefront.architecture as AuthoredClientArchitecture;
  const { extensions, decisions, ...metadata } = client;
  const structure = { ...metadata };
  Reflect.deleteProperty(structure, "features");
  const featureKeys = Object.keys(client.features.catalog.decisions);
  const featureExtensions = Object.keys(client.features.catalog.extensions);
  const pick = (record: Readonly<Record<string, unknown>>, keys: string[]) =>
    Object.fromEntries(Object.entries(record).filter(([id]) => keys.includes(id)));
  const omit = (record: Readonly<Record<string, unknown>>, keys: string[]) =>
    Object.fromEntries(Object.entries(record).filter(([id]) => !keys.includes(id)));
  for (const [id, owner] of Object.entries(authored.applications)) {
    if (owner.profile.id !== "react-client" || id === "storefront") continue;
    const { decisions: choices, extensions: capabilities, ...other } = owner.architecture as AuthoredClientArchitecture;
    Object.assign(owner, { architecture: { ...other, decisions: omit(choices, featureKeys),
      extensions: omit(capabilities, featureExtensions),
      featureDefaults: { extensions: pick(capabilities, featureExtensions), decisions: pick(choices, featureKeys) } } });
  }
  Object.assign(authored.applications.storefront, { architecture: {
    ...structure, extensions: omit(extensions, featureExtensions), decisions: omit(decisions, featureKeys),
    features: { catalog: {}, online: { decisions: { [localState]: "components-and-hooks" } } },
  } });
  return { ...authored, architectureVersion: 4 as const, defaults: {
    "react-client": { featureDefaults: { extensions: pick(extensions, featureExtensions),
      decisions: { ...pick(decisions, featureKeys), [localState]: "components" } } },
    "node-server": {}, package: {},
  } };
}

test("P02 v4 applies the template to an empty feature and keeps the local exception", () => {
  const files = renderConfigurationLayout(withDefaults());
  const loaded = readRepositoryConfiguration(readConfigurationFiles((file) => files[file]).parsed);
  expect(loaded.applications.storefront.architecture).toMatchObject({ features: {
    catalog: { decisions: { [localState]: "components" } },
    online: { decisions: { [localState]: "components-and-hooks" } },
  } });
});

function proposedClient(config: ReturnType<typeof withDefaults>) {
  return config.applications.storefront.architecture as {
    featureDefaults?: { extensions?: Record<string, unknown>; decisions?: Record<string, unknown> };
    features: Record<string, { extensions?: Record<string, unknown>; decisions?: Record<string, unknown>; presets?: Record<string, unknown> }>;
  };
}

test("A01 tracks profile, application template and local choices through changes", () => {
  const config = withDefaults();
  const client = proposedClient(config);
  client.features.new = {};
  const decisions = () => expandArchitectureDefaults(config).provenance?.applications.storefront;
  expect(decisions()?.units.new).toContainEqual(expect.objectContaining({
    id: localState, value: "components", source: { level: "profile", keys: ["defaults", "react-client", "featureDefaults", "decisions", localState] },
  }));
  client.featureDefaults = { decisions: { [localState]: "components-and-hooks" } };
  config.defaults["react-client"].featureDefaults.decisions[localState] = "components-and-hooks";
  client.features.new.decisions = { [localState]: "components" };
  expect(decisions()?.units.catalog).toContainEqual(expect.objectContaining({
    id: localState, value: "components-and-hooks", source: expect.objectContaining({ level: "owner-template" }),
  }));
  expect(decisions()?.units.new).toContainEqual(expect.objectContaining({
    id: localState, value: "components", source: expect.objectContaining({ level: "unit" }),
  }));
  expect(decisions()?.units.online).toContainEqual(expect.objectContaining({
    id: localState, value: "components-and-hooks", source: expect.objectContaining({ level: "unit" }),
  }));
  expect(resolveRepositoryModel(config).fingerprint).toBe(resolveRepositoryModel({
    ...config, applications: Object.fromEntries(Object.entries(config.applications).reverse()),
  }).fingerprint);
});

test("A02 rejects scope mistakes, unused profile keys and invalid shadowed choices", () => {
  const config = withDefaults();
  const client = proposedClient(config);
  client.featureDefaults = { decisions: { "global-style-organization": "single-file" } };
  Object.assign(client, { extensions: { "server-cache": true }, moduleDefaults: {} });
  Object.assign(config.defaults.package, { decisions: { missing: "invalid" } });
  config.defaults["react-client"].featureDefaults.decisions[localState] = "invalid";
  client.features.catalog.decisions = { [localState]: "components" };
  expect(validateRepositoryModelConfig(config)).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "applications.storefront.architecture.featureDefaults.decisions.global-style-organization" }),
    expect.objectContaining({ field: "applications.storefront.architecture.extensions.server-cache" }),
    expect.objectContaining({ field: "applications.storefront.architecture.moduleDefaults" }),
    expect.objectContaining({ field: "defaults.package.decisions.missing" }),
    expect.objectContaining({ field: `defaults.react-client.featureDefaults.decisions.${localState}`, code: "enum" }),
  ]));
});

test("A03 replaces structured values and lists, preserving false and nullable choices", () => {
  const config = withDefaults();
  const pkg = config.packages.domain.architecture;
  Object.assign(config.defaults.package, {
    featureDefaults: {
      extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": "directional", portable: null, "public-entries": ["browser.ts"] },
    },
  });
  const units = { orders: { extensions: { "ports-and-adapters": false }, decisions: { "public-entries": [] } } };
  Object.assign(pkg, { features: units });
  expect(readRepositoryConfiguration(config).packages.domain.policy.features?.orders).toMatchObject({
    portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: [],
  });
  Object.assign(config.defaults.package, { decisions: { layers: { domain: "src/domain" } } });
  expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({
    field: "defaults.package.decisions.layers.application", code: "required",
  }));
});

function cacheDefaults(config: ReturnType<typeof withDefaults>) {
  const template = config.defaults["react-client"].featureDefaults;
  Object.assign(template.extensions, { "backend-integration": true, "server-cache": true });
  Object.assign(template.decisions, { "api-operations": "flat", "api-contracts": "colocated",
    "server-cache-library": "tanstack-query", "cache-invalidation": "events" });
}

test("A01 keeps the same backend obligation through profile, template, preset and local parameters", () => {
  const config = withDefaults();
  cacheDefaults(config);
  const client = proposedClient(config);
  const query = { owner: { kind: "application", id: "storefront" }, unit: { kind: "feature", id: "catalog" } } as const;
  const obligation = () => {
    const obligations = resolveConfigurationChoices(config, query).obligations.filter(({ extension }) => extension === "backend-integration");
    expect(obligations).toHaveLength(1);
    expect(obligations[0]).toMatchObject({
      active: true, execution: { status: "not-run" },
      obligation: { kind: "implementation", definitionRule: "API-029", useRule: "API-030" },
    });
    return obligations[0];
  };
  expect(obligation()).toMatchObject({
    source: { level: "profile" },
    parameters: { "api-contracts": { value: "colocated", source: { level: "profile" } } },
  });
  client.featureDefaults = {
    extensions: { "backend-integration": true },
    decisions: { "api-contracts": "colocated" },
  };
  expect(obligation()).toMatchObject({
    source: { level: "owner-template" },
    parameters: { "api-contracts": { value: "colocated", source: { level: "owner-template" } } },
  });
  client.features.catalog.presets = { "backend-integration": { preset: "simple", version: 1 } };
  expect(obligation().parameters["api-contracts"]).toMatchObject({
    value: "colocated", source: { level: "preset", preset: { id: "simple", version: 1 } },
  });
  client.features.catalog.extensions = { "backend-integration": true };
  client.features.catalog.decisions = { "api-contracts": "colocated" };
  expect(obligation()).toMatchObject({
    source: { level: "unit" },
    parameters: { "api-contracts": { value: "colocated", source: { level: "unit" } } },
  });
});

test("A03 applies a changed template to empty declarations while respecting explicit pins", () => {
  const config = withDefaults();
  cacheDefaults(config);
  const client = proposedClient(config);
  client.features.online.decisions = { "api-contracts": "colocated" };
  const resolve = (id: string) => resolveConfigurationChoices(config, {
    owner: { kind: "application", id: "storefront" }, unit: { kind: "feature", id },
  }).obligations.find(({ extension }) => extension === "backend-integration");
  expect(resolve("catalog")?.parameters["api-contracts"]).toMatchObject({ value: "colocated", source: { level: "profile" } });
  expect(resolve("online")?.parameters["api-contracts"]).toMatchObject({ value: "colocated", source: { level: "unit" } });
  Object.assign(config.defaults["react-client"].featureDefaults.decisions, { "api-contracts": "dto" });
  expect(resolve("catalog")?.parameters["api-contracts"]).toMatchObject({ value: "dto", source: { level: "profile" } });
  expect(resolve("online")?.parameters["api-contracts"]?.value).toBe("colocated");
  Reflect.deleteProperty(client.features.online.decisions, "api-contracts");
  expect(resolve("online")?.parameters["api-contracts"]).toMatchObject({ value: "dto", source: { level: "profile" } });
  Reflect.deleteProperty(client.features, "online");
  expect(() => resolve("online")).toThrow(/Unknown feature "online"/);
  expect(resolve("catalog")?.active).toBe(true);
});

test("A04 requires fresh choices after a template disables a capability", () => {
  const config = withDefaults();
  cacheDefaults(config);
  const client = proposedClient(config);
  client.featureDefaults = { extensions: { "server-cache": false } };
  const obligation = () => resolveConfigurationChoices(config, {
    owner: { kind: "application", id: "storefront" }, unit: { kind: "feature", id: "online" },
  }).obligations.find(({ extension }) => extension === "server-cache");
  expect(obligation()).toMatchObject({ active: false, parameters: {}, execution: { status: "not-run" } });
  expect(readRepositoryConfiguration(config).applications.storefront.architecture).toMatchObject({
    features: { catalog: { extensions: { "server-cache": false }, decisions: { "server-cache-library": null } } },
  });
  client.features.online.extensions = { "server-cache": true };
  expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({
    field: "applications.storefront.architecture.features.online.decisions.server-cache-library",
  }));
  Object.assign(client.features.online.decisions!, { "server-cache-library": "tanstack-query", "cache-invalidation": "events" });
  expect(validateRepositoryModelConfig(config)).toEqual([]);
  expect(obligation()).toMatchObject({ active: true, parameters: {
    "server-cache-library": { value: "tanstack-query", source: { level: "unit" } },
  } });
  client.featureDefaults = { extensions: { "backend-integration": false } };
  expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({
    field: "applications.storefront.architecture.features.online.extensions.server-cache", code: "extension-prerequisite",
  }));
});

test("A05 qualifies identical feature names and different state responsibilities", () => {
  const config = withDefaults();
  const client = proposedClient(config);
  client.features.orders = {};
  const stateChoices = {
    extensions: { "client-state": true, "ui-state": true },
    decisions: {
      "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions", "state-selectors": "directory",
      "state-subscriptions": "atomic",
      "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions",
      "ui-state-selectors": "directory", "ui-state-actions": "directory", "ui-state-subscriptions": "atomic",
    },
  };
  const admin = config.applications.admin.architecture as ReturnType<typeof proposedClient>;
  client.features.orders = structuredClone(stateChoices);
  admin.features.orders = structuredClone(stateChoices);
  const unit = { kind: "feature", id: "orders" } as const;
  for (const id of ["storefront", "admin"]) {
    const obligations = resolveConfigurationChoices(config, { owner: { kind: "application", id }, unit }).obligations;
    expect(obligations).toEqual(expect.arrayContaining([
      expect.objectContaining({ extension: "client-state", module: "client-state", active: true,
        owner: { kind: "business-unit", applicationId: id, unitId: "orders", workspaceId: id } }),
      expect.objectContaining({ extension: "ui-state", module: "ui-state", active: true,
        owner: { kind: "business-unit", applicationId: id, unitId: "orders", workspaceId: id } }),
    ]));
  }
  const packageObligations = resolveConfigurationChoices(config, { owner: { kind: "package", id: "domain" }, unit }).obligations;
  expect(packageObligations).toContainEqual(expect.objectContaining({
    extension: "ports-and-adapters", active: true,
    owner: expect.objectContaining({ kind: "package", packageId: "domain", feature: "orders" }),
  }));
  expect(packageObligations.some(({ module }) => module === "client-state" || module === "ui-state")).toBe(false);
});

test("A05 resolves presets between the template and local choices", () => {
  const config = withDefaults();
  cacheDefaults(config);
  const client = proposedClient(config);
  client.features.catalog.presets = { "backend-integration": { preset: "advanced", version: 1 } };
  client.features.catalog.decisions = { "api-operations": "flat", "typed-switch-exhaustiveness": true };
  expect(validateRepositoryModelConfig(config)).toEqual([]);
  expect(expandArchitectureDefaults(config).provenance?.applications.storefront.units.catalog).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "api-contracts", value: "dto", source: expect.objectContaining({ level: "preset", preset: { id: "advanced", version: 1 } }) }),
    expect.objectContaining({ id: "api-operations", value: "flat", source: expect.objectContaining({ level: "unit" }) }),
  ]));
  client.features.catalog.presets = { "backend-integration": { preset: "advanced", version: 42 } };
  expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({
    field: "applications.storefront.architecture.features.catalog.presets.backend-integration.version", code: "unsupported-version",
  }));
  client.features.catalog.presets = { "backend-integration": { preset: "advanced", version: 1 } };
  client.features.catalog.extensions = { "backend-integration": false };
  expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({ code: "preset-prerequisite" }));
});

test("A06 resolves server runtime and module templates independently", () => {
  const config = withDefaults();
  Object.assign(config.defaults["node-server"], {
    extensions: { http: null, logging: null, schedule: null, workers: null },
    moduleDefaults: { extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "directional", portable: null } },
  });
  const api = config.applications.api.architecture;
  Object.assign(api, {
    moduleDefaults: { decisions: { "ports-and-adapters-layout": "flat" } },
    modules: { orders: { decisions: { storage: "memory" } }, audit: {} },
  });
  const worker = structuredClone(config.applications.api);
  Object.assign(worker, { workspaceId: "worker", architecture: { ...worker.architecture,
    extensions: {}, moduleDefaults: {}, modules: { orders: {} } } });
  Object.assign(config.workspaces, { worker: { root: "services/worker", manifest: "services/worker/package.json" } });
  Object.assign(config.applications, { worker });
  const runtime = readRepositoryConfiguration(config);
  expect(runtime.applications.api.architecture).toMatchObject({
    fastify: expect.any(Object), modules: { orders: { storage: "memory", portsAndAdaptersLayout: "flat" } },
  });
  expect(runtime.applications.worker.architecture).not.toHaveProperty("fastify");
  expect(runtime.applications.worker.architecture).toMatchObject({ modules: { orders: { portsAndAdaptersLayout: "directional" } } });
});

test("A07 restricts package feature templates to repeated package layers", () => {
  const config = withDefaults();
  Object.assign(config.defaults.package, {
    featureDefaults: { extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "directional", portable: null } },
  });
  const contracts = config.packages.contracts.architecture;
  Object.assign(contracts.decisions, { layout: "flat" });
  Object.assign(config.packages.domain.architecture, { features: { orders: {} } });
  expect(readRepositoryConfiguration(config).packages.domain.policy.features?.orders.portsAndAdaptersLayout).toBe("directional");
  expect(readRepositoryConfiguration(config).packages.contracts.policy).not.toHaveProperty("features");
  Object.assign(contracts.decisions, { layout: "layered" });
  expect(validateRepositoryModelConfig(config)).toEqual([]);
  Object.assign(contracts, { featureDefaults: {} });
  expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({
    field: "packages.contracts.architecture.featureDefaults", code: "invalid-scope",
  }));
});

test("A08 preserves v4 design intent, verifies the fingerprint and requires explicit active choices", () => {
  const config: AuthoredRepositoryConfigV4 = withDefaults();
  const design = createRepositoryDesign(config);
  expect(design.apiVersion).toBe("monoatlas.repository-design/v3");
  expect(design.config).toEqual(config);
  expect(readRepositoryDesign(design)).toEqual(readRepositoryConfiguration(config));
  expect(() => readRepositoryDesign({ ...design, apiVersion: "monoatlas.repository-design/v2" })).toThrow(/architecture format/);
  const modified = structuredClone(design);
  Object.assign(modified.config.defaults["react-client"].featureDefaults!.decisions!, { [localState]: "components-and-hooks" });
  expect(() => readRepositoryDesign(modified)).toThrow(/fingerprint/);
  expect(validateRepositoryModelConfig({ ...config, architectureVersion: 5 })).toEqual([
    expect.objectContaining({ field: "architectureVersion", code: "unsupported-version" }),
  ]);
  Reflect.deleteProperty(config.defaults["react-client"].featureDefaults!.decisions!, localState);
  expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({
    field: `applications.storefront.architecture.featureDefaults.decisions.${localState}`, code: "required",
  }));
});

function writeFiles(root: string, files: Record<string, string>) {
  for (const [file, contents] of Object.entries(files)) {
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, contents);
  }
}

test("B01 accepts empty owner indices and includes nested support files by logical path", () => {
  const { defaults } = withDefaults();
  const safe = authorRepositoryConfiguration(repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] }));
  const files = renderConfigurationLayout({ ...safe, architectureVersion: 4, defaults });
  expect(files[".monoatlas/config/applications.yaml"]).toBe("{}\n");
  expect(files[".monoatlas/config/packages.yaml"]).toBe("{}\n");
  expect(readConfigurationFiles((file) => files[file]).parsed).toEqual(readRepositoryConfiguration(safe));

  const config = withDefaults();
  const nested = renderConfigurationLayout(config);
  const api = ".monoatlas/config/applications/api.yaml";
  nested[api] = nested[api].replace('"routes": []', '"routes": !include config/applications/api-routes.yaml');
  nested[".monoatlas/config/applications/api-routes.yaml"] = "[]\n";
  const loaded = readConfigurationFiles((file) => nested[file]);
  expect(loaded.files.get(".monoatlas/config/applications/api-routes.yaml")?.keys).toEqual([
    "applications", "api", "architecture", "extensions", "http", "routes",
  ]);
  expect(loaded.parsed).toEqual(readRepositoryConfiguration(config));
});

test("B02 reports layout errors even if an owner's content is invalid and blocks scoped analysis", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-v4-"));
  try {
    const files = renderConfigurationLayout(withDefaults());
    files[".monoatlas/config/packages.yaml"] = files[".monoatlas/config/packages.yaml"]
      .replace("domain: !include config/packages/domain.yaml", "domain: {}");
    files[".monoatlas/config/applications.yaml"] = files[".monoatlas/config/applications.yaml"]
      .replace("api: !include config/applications/api.yaml", "api: !include config/applications/wrong.yaml");
    files[".monoatlas/config/applications/wrong.yaml"] = "defaults: {}\n";
    writeFiles(root, files);
    const layout = inspectConfigurationLayoutWith(loadConfigurationFiles, root);
    expect(layout.ok).toBe(false);
    expect(layout.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: ".monoatlas/config/applications.yaml", field: "applications.api" }),
      expect.objectContaining({ path: ".monoatlas/config/packages.yaml", field: "packages.domain" }),
      expect.objectContaining({ path: ".monoatlas/config/packages/domain.yaml", field: "configuration" }),
      expect.objectContaining({ path: ".monoatlas/config/applications/wrong.yaml", field: "applications.api.defaults" }),
    ]));
    const result = await analyzeRepository({ root, command: "check", scope: { mode: "selected", owners: ["application:storefront"] } });
    expect(result).toMatchObject({ ok: false, diagnostics: [], execution: { records: [] }, configuration: { status: "invalid" } });
    expect(result.errors).toContainEqual(expect.objectContaining({ stage: "configuration", code: "configuration-layout",
      field: "packages.domain", path: ".monoatlas/config/packages.yaml" }));
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("B03 rejects repeated or escaping includes, cycles, duplicate keys and case collisions", () => {
  const valid = renderConfigurationLayout(withDefaults());
  const index = ".monoatlas/config/applications.yaml";
  const errors = [
    ["api: !include config/applications/api.yaml\napi: {}\n", /keys must be unique/],
    ["api: !include config/applications/api.yaml\nother: !include config/applications/api.yaml\n", /included once/],
    ["api: !include config/../config.yaml\n", /under config/],
    ["api: !include config/applications.yaml\n", /form a cycle/],
  ] as const;
  for (const [contents, message] of errors) {
    const files: Record<string, string> = { ...valid, [index]: contents };
    expect(() => readConfigurationFiles((file) => files[file])).toThrow(message);
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-v4-case-"));
  try {
    writeFiles(root, { ...valid, ".monoatlas/config/applications/API.yaml": "{}\n" });
    expect(() => loadConfigurationFiles(root)).toThrow(/differs only by letter case/);
    fs.rmSync(path.join(root, ".monoatlas/config/applications/API.yaml"));
    fs.symlinkSync(path.join(root, ".monoatlas/config/applications/api.yaml"),
      path.join(root, ".monoatlas/config/applications/linked.yaml"));
    expect(() => loadConfigurationFiles(root)).toThrow(/symbolic link in a managed owner directory/);
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("B04 reports v4 repetition and architecture aliases under independent controls", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-v4-rules-"));
  try {
    const config = withDefaults();
    const client = proposedClient(config);
    config.defaults["react-client"].featureDefaults.decisions[localState] = "components-and-hooks";
    client.features.catalog.decisions = { [localState]: "components-and-hooks" };
    const files = renderConfigurationLayout(config);
    const owner = ".monoatlas/config/applications/storefront.yaml";
    files[owner] = files[owner].replace('"catalog": {', '"catalog": &shared {')
      .replace(/"online": \{\s*"decisions": \{[^}]+\}\s*\}/, '"online": *shared')
      .replace('"rules": {}', '"rules": &shared {}');
    writeFiles(root, files);
    const run = () => checkOperationContracts(createOperationCollector, { root, config: loadConfig(root),
      projects: [], selected: true, scope: { full: true } });
    const output = run();
    expect(output.errors).toEqual([]);
    expect(output.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "TOOLING-013", location: expect.objectContaining({ file: owner }) }),
      expect.objectContaining({ ruleId: "TOOLING-014", location: expect.objectContaining({ file: owner, line: expect.any(Number) }) }),
      expect.objectContaining({ ruleId: "TOOLING-015", location: expect.objectContaining({ file: owner, line: expect.any(Number) }) }),
    ]));
    expect(inspectRepositoryModelPath(config, owner).ruleApplications).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "TOOLING-014" }), expect.objectContaining({ ruleId: "TOOLING-015" }),
    ]));
    fs.writeFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), JSON.stringify({
      ...config.tooling, rules: { "TOOLING-014": { enabled: false, severity: null, options: {}, exceptions: [] },
        "TOOLING-015": { enabled: true, severity: null, options: {}, exceptions: [owner] } },
    }));
    const controlled = run();
    expect(controlled.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["TOOLING-013"]);
    expect(controlled.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "TOOLING-014", status: "disabled" }),
      expect.objectContaining({ ruleId: "TOOLING-015", status: "excepted" }),
    ]));
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("B05 configuration fingerprints include the value and declaration file", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-v4-fingerprint-"));
  try {
    const config = withDefaults();
    writeFiles(root, renderConfigurationLayout(config));
    const memo = { fileDigests: new Map<string, string>(), ignoredPaths: new Map<string, boolean>() };
    const fingerprint = () => workspaceInputFingerprint(root, [], null, memo);
    const before = fingerprint();
    config.defaults["react-client"].featureDefaults.decisions[localState] = "components-and-hooks";
    writeFiles(root, renderConfigurationLayout(config));
    const changed = fingerprint();
    expect(changed).not.toBe(before);
    proposedClient(config).features.catalog = { decisions: { [localState]: "components-and-hooks" } };
    writeFiles(root, renderConfigurationLayout(config));
    expect(fingerprint()).not.toBe(changed);
    const loaded = loadConfigurationFiles(root);
    const provenance = expandArchitectureDefaults(loaded.authored).provenance;
    const source = provenance?.applications.storefront.units.catalog.find(({ id }) => id === localState)?.source;
    expect(configurationSourceAt(source!.keys, [...loaded.files].map(([file, { keys }]) => ({ file, keys })))).toEqual({
      file: ".monoatlas/config/applications/storefront.yaml", keys: ["architecture", "features", "catalog", "decisions", localState],
    });
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("C01 and C04 apply explicit local pinning and inheritance and reject stale root inputs", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-v4-edits-"));
  try {
    const owner = ".monoatlas/config/applications/storefront.yaml";
    const original = withDefaults();
    const config = { ...original, applications: { storefront: original.applications.storefront },
      packages: {}, unmanaged: {}, workspaces: { storefront: original.workspaces.storefront } };
    const tools = config.tooling.tools as Record<string, object>;
    Object.assign(tools, {
      typecheck: { enabled: false, projects: [] },
      eslint: { ...tools.eslint, enabled: false },
      knip: { ...tools.knip, enabled: false },
    });
    Object.assign(config.tooling.typescript as object, { projects: ["apps/storefront/tsconfig.json"], lintProject: null });
    writeFiles(root, { ...renderConfigurationLayout(config), "package.json": '{"name":"v4-edit-fixture","private":true,"workspaces":["apps/*"]}',
      "apps/storefront/package.json": '{"name":"@fixture/storefront","type":"module","dependencies":{"react":"^19.0.0","react-dom":"^19.0.0"}}',
      "apps/storefront/src/app/main.ts": 'import "../shared/ui/styles/globals.css";\n',
      "apps/storefront/src/shared/ui/styles/globals.css": ":root { color-scheme: light; }\n",
      "apps/storefront/src/features/catalog/index.ts": "export const catalog = 1;\n",
      "apps/storefront/src/features/online/index.ts": "export const online = 1;\n",
      "apps/storefront/tsconfig.json": '{"include":["src/**/*.ts"],"compilerOptions":{"strict":true}}' });
    fs.symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"), "dir");
    const target = { owner: { kind: "application" as const, id: "storefront" }, scope: "feature" as const, unit: "catalog" };
    const local = planRepositoryChange({ root, change: { kind: "edit-architecture-choice", edit: {
      target, action: "set", choice: "decisions", id: localState, value: "components",
    } } });
    expect(local.blockers).toEqual([]);
    expect(local.operations[0].configurationFiles).toMatchObject([{ path: owner }]);
    const applied = await applyRepositoryChangePlan({ root, plan: local });
    expect(applied, JSON.stringify({ issues: applied.issues, errors: applied.verification?.errors, diagnostics: applied.verification?.diagnostics })).toMatchObject({ ok: true });
    const shared = { kind: "edit-architecture-choice", edit: { target: { profile: "react-client" as const, scope: "template" as const },
      choice: "decisions" as const, id: localState, action: "set" as const, value: "components-and-hooks" } };
    const preview = planRepositoryChange({ root, change: shared });
    const weakened = planRepositoryChange({ root, change: { kind: "edit-architecture-choice", edit: {
      target, action: "set", choice: "decisions", id: localState, value: "components-and-hooks",
    } } });
    expect(weakened.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ code: "review-architecture-policy-change", automatic: false })]));
    const unchanged = planRepositoryChange({ root, change: { kind: "edit-architecture-choice", edit: {
      target, action: "inherit", choice: "decisions", id: localState,
    } } });
    expect(unchanged.tasks.some(({ code }) => code === "review-architecture-policy-change")).toBe(false);
    expect(unchanged.monorepoChange?.architectureChoice?.changed).toEqual(expect.arrayContaining([
      expect.objectContaining({ unit: "catalog", before: expect.objectContaining({ value: "components", source: expect.objectContaining({ level: "unit" }) }),
        after: expect.objectContaining({ value: "components", source: expect.objectContaining({ level: "profile" }) }) }),
    ]));
    fs.appendFileSync(path.join(root, ".monoatlas/config.yaml"), "# subsequent edit\n");
    expect(validateRepositoryChangePlan({ root, plan: preview })).toMatchObject({ valid: false });
    expect(await applyRepositoryChangePlan({ root, plan: preview })).toMatchObject({ ok: false });
    const planned = planRepositoryChange({ root, change: shared });
    expect(planned.monorepoChange?.architectureChoice?.overridden).toEqual(expect.arrayContaining([
      expect.objectContaining({ unit: "catalog" }),
    ]));
    expect(await applyRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true });
    expect(loadConfigurationFiles(root).parsed).toMatchObject({ applications: { storefront: { architecture: {
      features: { catalog: { decisions: { [localState]: "components" } } },
    } } } });
    const inherit = planRepositoryChange({ root, change: { kind: "edit-architecture-choice", edit: {
      target, action: "inherit", choice: "decisions", id: localState,
    } } });
    expect(await applyRepositoryChangePlan({ root, plan: inherit })).toMatchObject({ ok: true });
    expect(loadConfigurationFiles(root)).toMatchObject({
      authored: { applications: { storefront: { architecture: { features: { catalog: {} } } } } },
      parsed: { applications: { storefront: { architecture: { features: { catalog: { decisions: { [localState]: "components-and-hooks" } } } } } } },
    });
    const authored = loadConfigurationFiles(root).authored as AuthoredRepositoryConfigV4;
    expect(authored.applications.storefront.architecture).toMatchObject({ features: { catalog: {} } });
    expect((authored.applications.storefront.architecture as { features: Record<string, unknown> }).features.catalog).toEqual({});
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("C02 keeps authored architecture and unrelated files when changing only testing", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-v4-testing-edits-"));
  try {
    const files = renderConfigurationLayout(withDefaults());
    const owner = ".monoatlas/config/applications/storefront.yaml";
    files[owner] = files[owner].replace('"catalog": {}', '"catalog": {} # keep the named feature\n');
    writeFiles(root, files);
    const baseline = loadConfigurationFiles(root);
    const config = structuredClone(baseline.parsed) as ReturnType<typeof readRepositoryConfiguration>;
    Object.assign(config.applications.storefront, { testing: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none" } });
    const writes = patchConfigurationFiles(baseline, config);
    expect(writes.map(({ path: file }) => file)).toEqual([owner]);
    expect(writes[0].contents).toContain("# keep the named feature");
    fs.writeFileSync(path.join(root, owner), writes[0].contents!);
    expect(loadConfigurationFiles(root).authored).toMatchObject({
      applications: { storefront: { architecture: { features: { catalog: {}, online: { decisions: { [localState]: "components-and-hooks" } } } } } },
    });
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test.each([2, 3])("D03 migrates v%i with a read-only preview and an empty second pass", (architectureVersion) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-v4-migrate-"));
  try {
    const initial = { ...baseline(), architectureVersion };
    if (architectureVersion === 2) {
      Reflect.deleteProperty(initial.packages.domain.architecture.extensions, "source-lint");
      Reflect.deleteProperty(initial.packages.domain.architecture.decisions, "facade");
      Reflect.deleteProperty(initial.packages.domain.architecture.decisions, "portable");
    }
    const original = JSON.stringify(initial, null, 2);
    writeFiles(root, { ".monoatlas/config.yaml": original });
    const before = loadConfigurationFiles(root).parsed;
    const preview = migrateConfigurationV4(root);
    expect(preview.applied).toBe(false);
    expect(preview.writes).toContainEqual({ kind: "create", path: ".monoatlas/config/packages/domain.yaml" });
    expect(preview.transfers.length).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(original);
    expect(migrateConfigurationV4(root, { apply: true })).toMatchObject({ writes: preview.writes, applied: true });
    const after = loadConfigurationFiles(root);
    expect(after.parsed).toEqual(before);
    expect(inspectConfigurationLayoutWith(loadConfigurationFiles, root).ok).toBe(true);
    expect(migrateConfigurationV4(root, { apply: true })).toMatchObject({ writes: [], applied: false });
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("formats existing v4 profile defaults and owner templates without changing effective choices", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-v4-format-"));
  const entrypoint = ".monoatlas/config.yaml";
  const renderer = ".monoatlas/config/applications/storefront.yaml";
  const api = ".monoatlas/config/applications/api.yaml";
  try {
    const config = withDefaults();
    const files = renderConfigurationLayout(config);
    // Reproduce sparse v4 as authored before all profile choices were listed.
    const defaultsStart = files[entrypoint].indexOf('"defaults": ');
    const includesStart = files[entrypoint].indexOf("workspaces:");
    files[entrypoint] = `${files[entrypoint].slice(0, includesStart)}defaults: ${JSON.stringify(config.defaults)}\n${files[entrypoint].slice(includesStart, defaultsStart)}`;
    for (const [file, section] of [[renderer, "featureDefaults"], [api, "moduleDefaults"]]) {
      const owner = JSON.parse(files[file]) as { architecture: Record<string, unknown> };
      delete owner.architecture[section];
      owner.architecture[section] = { extensions: { "ports-and-adapters": null }, decisions: { [section === "moduleDefaults" ? "portable" : localState]: null } };
      files[file] = JSON.stringify(owner, null, 2).replace(`    "${section}": {`, `    # retained template note\n    "${section}": {`);
    }
    writeFiles(root, files);
    const before = loadConfigurationFiles(root).parsed;
    expect(inspectConfigurationLayoutWith(loadConfigurationFiles, root).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: entrypoint, field: "defaults.node-server.moduleDefaults" }),
      expect.objectContaining({ path: renderer, field: "architecture" }),
      expect.objectContaining({ path: api, field: "architecture" }),
    ]));
    const preview = migrateConfigurationV4(root);
    expect(preview.writes.map(({ path }) => path).sort()).toEqual([api, entrypoint, renderer].sort());
    expect(fs.readFileSync(path.join(root, renderer), "utf8")).toBe(files[renderer]);
    expect(migrateConfigurationV4(root, { apply: true })).toMatchObject({ applied: true });
    const after = loadConfigurationFiles(root);
    expect(after.parsed).toEqual(before);
    expect(after.authored).toMatchObject({ defaults: {
      "react-client": { featureDefaults: { decisions: { [localState]: "components" } } },
      "node-server": { extensions: { http: null }, moduleDefaults: { extensions: { "ports-and-adapters": null } } },
      package: { featureDefaults: { decisions: { portable: null } } },
    }, applications: {
      storefront: { architecture: { featureDefaults: {}, features: { catalog: {} } } },
      api: { architecture: { moduleDefaults: {} } },
    } });
    const authored = after.authored as AuthoredRepositoryConfigV4;
    expect(authored.applications.storefront.architecture).toHaveProperty("featureDefaults", {});
    expect(authored.applications.api.architecture).not.toHaveProperty("moduleDefaults.decisions");
    expect(authored.packages.domain.architecture).not.toHaveProperty("featureDefaults");
    expect(after.files.get(entrypoint)?.source).toMatch(/workspaces: !include[\s\S]*packages: !include[\s\S]*defaults:/);
    for (const file of [renderer, api]) expect(after.files.get(file)?.source).toContain("# retained template note");
    expect(inspectConfigurationLayoutWith(loadConfigurationFiles, root).ok).toBe(true);
    expect(migrateConfigurationV4(root).writes).toEqual([]);
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("clearing a profile choice restores null and clearing an owner override restores omission", () => {
  const files = renderConfigurationLayout(withDefaults());
  const config = readConfigurationFiles((file) => files[file]).authored as AuthoredRepositoryConfigV4;
  const choice = { target: { profile: "node-server", scope: "template" }, choice: "decisions", id: "ports-and-adapters-layout" } as const;
  const selected = editRepositoryArchitectureChoice(config, { ...choice, action: "set", value: "directional" });
  const cleared = editRepositoryArchitectureChoice(selected.config, { ...choice, action: "inherit" });
  expect(cleared.config.defaults["node-server"].moduleDefaults?.decisions?.[choice.id]).toBeNull();
  expect(readRepositoryConfiguration(cleared.config)).toEqual(readRepositoryConfiguration(config));
  const ownerChoice = { target: { owner: { kind: "application", id: "storefront" }, scope: "template" }, choice: "decisions", id: localState } as const;
  const updated = editRepositoryArchitectureChoice(config, { ...ownerChoice, action: "set", value: "components-and-hooks" });
  const restored = editRepositoryArchitectureChoice(updated.config, { ...ownerChoice, action: "inherit" });
  expect(restored.config.applications.storefront.architecture).not.toHaveProperty("featureDefaults.decisions.ui-local-state");
  expect(readRepositoryConfiguration(restored.config)).toEqual(readRepositoryConfiguration(config));
  const updatedProfile = editRepositoryArchitectureChoice(restored.config, {
    ...ownerChoice, target: { profile: "react-client", scope: "template" }, action: "set", value: "components-and-hooks",
  });
  expect(readRepositoryConfiguration(updatedProfile.config).applications.storefront.architecture).toMatchObject({
    features: { catalog: { decisions: { [localState]: "components-and-hooks" } } },
  });
});

test("keeps an explicit legacy clear when a package template would otherwise inherit a concrete value", () => {
  const config = withDefaults();
  Object.assign(config.defaults.package, { featureDefaults: {
    extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "directional" },
  } });
  Object.assign(config.packages.domain.architecture, { featureDefaults: { decisions: { "ports-and-adapters-layout": null } } });
  const files = renderConfigurationLayout(config);
  const loaded = readConfigurationFiles((file) => files[file]);
  expect(loaded.authored).toMatchObject({ packages: { domain: { architecture: {
    featureDefaults: { decisions: { "ports-and-adapters-layout": false } },
  } } } });
  expect(loaded.parsed).toEqual(readRepositoryConfiguration(config));
});

test("D04 moves shared architecture with aliases and preserves comments and existing includes", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-v4-migrate-aliases-"));
  try {
    const original = baseline();
    const files = renderConfigurationLayout(original);
    const index = ".monoatlas/config/applications.yaml";
    const file = ".monoatlas/config/applications/storefront.yaml";
    const app = JSON.stringify(original.applications.storefront, null, 2)
      .replace('"catalog": {', '"catalog": &shared {')
      .replace(/"online": \{[\s\S]*?"presets": \{\}\s*\}/, '"online": *shared')
      .replace('"ui-local-state": "components-and-hooks",', '"ui-local-state": "components-and-hooks", # retain this convention\n');
    files[file] = app;
    files[index] = `storefront: !include config/applications/storefront.yaml
admin: ${JSON.stringify(original.applications.admin)}
api: ${JSON.stringify(original.applications.api)}
`;
    writeFiles(root, files);
    const before = loadConfigurationFiles(root).parsed;
    expect(migrateConfigurationV4(root, { apply: true })).toMatchObject({ applied: true });
    const after = loadConfigurationFiles(root);
    expect(after.parsed).toEqual(before);
    expect(after.files.get(index)?.source).toContain("storefront: !include config/applications/storefront.yaml");
    expect([...after.files.values()].some(({ source }) => source.includes("# retain this convention"))).toBe(true);
    expect(after.files.get(file)?.source).not.toContain("*shared");
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("D05 refuses a destination collision and recovers after an interrupted migration", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-v4-migrate-recovery-"));
  try {
    const original = JSON.stringify(baseline());
    const owner = ".monoatlas/config/packages/domain.yaml";
    writeFiles(root, { ".monoatlas/config.yaml": original, [owner]: "# user file\n{}\n" });
    expect(() => migrateConfigurationV4(root, { apply: true })).toThrow(/destination already exists/);
    expect(fs.readFileSync(path.join(root, owner), "utf8")).toBe("# user file\n{}\n");
    fs.rmSync(path.join(root, owner));
    const entry = new URL("../../../dist/public/config.js", import.meta.url).href;
    const script = `import fs from 'node:fs'; const link = fs.linkSync; fs.linkSync = (from, to) => { link(from, to); if (to.endsWith(${JSON.stringify("/" + owner)})) process.exit(71); }; const api = await import(${JSON.stringify(entry)}); api.migrateConfigurationV4(${JSON.stringify(root)}, { apply: true });`;
    const child = spawnSync(process.execPath, ["--input-type=module"], { encoding: "utf8", input: script });
    expect(child.status, child.stderr).toBe(71);
    expect(() => migrateConfigurationV4(root, { apply: true })).toThrow(/needs recovery/);
    expect(migrateConfigurationV4(root, { recover: true })).toMatchObject({ recovery: "rolled-back" });
    expect(fs.existsSync(path.join(root, owner))).toBe(false);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(original);
    expect(migrateConfigurationV4(root, { apply: true })).toMatchObject({ applied: true });
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test("E01 and E02 CLI and path inspection agree on winner and edit destination", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-v4-resolution-"));
  try {
    const config = withDefaults();
    cacheDefaults(config);
    const client = proposedClient(config);
    client.featureDefaults = { extensions: { "server-cache": false } };
    client.features.online.extensions = { "server-cache": true };
    Object.assign(client.features.online.decisions!, { "server-cache-library": "tanstack-query", "cache-invalidation": "events" });
    writeFiles(root, renderConfigurationLayout(config));
    const cli = path.resolve("packages/cli/bin/matlas.js");
    const run = (...args: string[]) => spawnSync(process.execPath, [cli, "config", "resolve", ...args], { cwd: root, encoding: "utf8" });
    const output = run("--application", "storefront", "--feature", "online", "--format", "json", "--full");
    expect(output.status, output.stderr || output.stdout).toBe(0);
    const parsed = JSON.parse(output.stdout) as ConfigurationResolution;
    expect(parsed).toMatchObject({ apiVersion: "monoatlas.configuration-resolution/v1", architectureVersion: 4, profile: "react-client" });
    expect(parsed.obligations).toContainEqual(expect.objectContaining({
      extension: "server-cache", active: true, execution: { status: "not-run" },
      source: expect.objectContaining({ file: ".monoatlas/config/applications/storefront.yaml" }),
    }));
    const choice = parsed.choices.find(({ id }) => id === "api-operations")!;
    expect(choice).toMatchObject({ value: "flat", active: true,
      source: { level: "profile", file: ".monoatlas/config.yaml", keys: ["defaults", "react-client", "featureDefaults", "decisions", "api-operations"] },
      edit: { file: ".monoatlas/config/applications/storefront.yaml", keys: ["architecture", "features", "online", "decisions", "api-operations"] },
    });
    const text = run("--application", "storefront", "--feature", "catalog", "--format", "text");
    expect(text.stdout).toContain("backend-integration obligation (not run)");
    expect(text.stdout).toContain("server-cache-library = null (inactive");
    expect(text.stdout).toContain(".monoatlas/config/applications/storefront.yaml#architecture.featureDefaults.extensions.server-cache");
    expect(run("--application", "api", "--module", "audit", "--format", "text").stdout).toContain("module audit");
    expect(run("--application", "storefront", "--module", "catalog").status).not.toBe(0);
    expect(run("--application", "other").status).not.toBe(0);
    expect(run("--application", "storefront", "--package", "domain").status).not.toBe(0);
    const target = "apps/storefront/src/features/online/ui/view.tsx";
    const onDisk = inspectRepositoryPath({ root, target }).ownerChoices?.choices.find(({ id, owner }) =>
      id === "api-operations" && owner.kind === "business-unit");
    expect(onDisk).toMatchObject({ value: choice.value, active: choice.active, source: { level: choice.source!.level, file: choice.source!.file }, edit: choice.edit });
    const browser = inspectRepositoryModelPath(config, target).ownerChoices?.choices.find(({ id, owner }) =>
      id === "api-operations" && owner.kind === "business-unit");
    expect(browser).toMatchObject({ value: choice.value, active: choice.active,
      source: { level: choice.source!.level, file: null, keys: choice.source!.logicalKeys } });
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});
