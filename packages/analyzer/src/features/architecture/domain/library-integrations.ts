import { catalog as decisions, skeleton } from "#src/features/architecture/domain/catalog-data.js";
import rawCatalog from "#src/features/architecture/domain/library-integration-catalog.json" with { type: "json" };
import type {
  ArchitectureDecisionCatalog, ArchitectureReferenceNode, LibraryIntegrationCatalog, ReferenceArchitecture,
  ResolvedLibraryIntegration,
} from "#src/features/architecture/domain/model.js";
import { resolveArchitecturePath } from "#src/features/architecture/domain/node-inspection.js";
import type { PortableScope } from "#src/features/architecture/domain/portable-architecture.js";

const catalog = rawCatalog as LibraryIntegrationCatalog;
export const libraryIntegrationCatalog = catalog;

/** Validate the data contract without loading executable adapters into browser clients. */
export function validateLibraryIntegrationCatalog(
  value = catalog,
  { architectureCatalog = decisions, ruleIds }: { architectureCatalog?: ArchitectureDecisionCatalog; ruleIds?: Iterable<string> } = {},
): LibraryIntegrationCatalog {
  const fail = (field: string, message: string) => { throw new TypeError(`Library integration ${field}: ${message}`); };
  if (value?.apiVersion !== "monoatlas.library-integrations/v1" || !value.integrations ||
      typeof value.integrations !== "object" || Array.isArray(value.integrations)) fail("catalog", "unsupported catalog contract");
  const roles = ["domain", "application", "infrastructure", "ui", "composition", "state"];
  const array = (entries: readonly string[], field: string, allowed?: Iterable<string>) => {
    if (!Array.isArray(entries) || entries.some((entry) => typeof entry !== "string" || !entry) ||
        new Set(entries).size !== entries.length) fail(field, "expected unique string values");
    if (allowed && entries.some((entry) => ![...allowed].includes(entry))) fail(field, "unknown reference");
  };
  const nodeIds = [...skeleton, ...Object.values(architectureCatalog.extensions).flatMap((entry) => entry.nodes ?? []),
    ...Object.values(architectureCatalog.decisions).flatMap((entry) => Object.values(entry.options).flatMap((option) => option.nodes ?? []))].map((node) => node.nodeId);
  const selections = new Set();
  for (const [id, definition] of Object.entries(value.integrations)) {
    if (!definition || typeof definition !== "object" || Array.isArray(definition)) fail(id, "expected an integration definition");
    const decision = architectureCatalog.decisions[definition.decision];
    if (!/^[a-z][a-z0-9-]*$/.test(id) || !definition.label) fail(id, "requires an id and label");
    if (!decision?.options[definition.value]) fail(id, "unknown architecture decision or option");
    if (decision.module !== definition.module || decision.scope !== definition.scope) fail(id, "module and scope must match the owning decision");
    const selection = `${definition.decision}:${definition.value}`;
    if (selections.has(selection)) fail(id, "duplicate decision selection");
    selections.add(selection);
    array(definition.requires, `${id}.requires`, Object.keys(value.integrations));
    array(definition.conflicts, `${id}.conflicts`, Object.keys(value.integrations));
    if (definition.requires.includes(id) || definition.conflicts.includes(id)) fail(id, "cannot require or conflict with itself");
    if (definition.requires.some((dependency) => definition.conflicts.includes(dependency))) fail(id, "required integrations cannot also conflict");
    if (definition.eslintAdapter !== undefined && !/^[a-z][a-z0-9-]*$/.test(definition.eslintAdapter)) fail(id, "invalid ESLint adapter identity");
    if (definition.seed) {
      if (!/^[a-z][a-z0-9-]*$/.test(definition.seed.adapter)) fail(id, "invalid seed adapter identity");
      if (definition.seed.example !== undefined && architectureCatalog.examples?.[definition.seed.example]?.integration !== id) fail(id, "unknown or mismatched seed example");
      array(definition.seed.requiredNodes, `${id}.seed.requiredNodes`, nodeIds);
    }
    for (const kind of ["imports", "dependencies", "usage"] as const) {
      array(definition.checks?.[kind], `${id}.checks.${kind}`, ruleIds);
    }
    const policyRules = new Set([...(decision.policies ?? []), ...(decision.options[definition.value].policies ?? [])]
      .flatMap((policy) => architectureCatalog.policies[policy]?.checks ?? []).flatMap((check) => check.rules));
    for (const rule of Object.values(definition.checks).flat()) {
      if (!/^[A-Z]+-\d{3}$/.test(rule) || !policyRules.has(rule)) fail(id, `check "${rule}" must be bound by the selected architecture policy`);
    }
    array(definition.review, `${id}.review`);
    if (!Array.isArray(definition.packages) || definition.packages.length === 0) fail(id, "requires package definitions");
    const names = new Set();
    for (const entry of definition.packages) {
      if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(entry.name) || names.has(entry.name)) fail(id, "invalid or duplicate package name");
      names.add(entry.name);
      if (!/^\d+\.\d+\.\d+$/.test(entry.version) || !Number.isInteger(entry.supportedMajor) ||
          Number(entry.version.split(".")[0]) !== entry.supportedMajor) fail(entry.name, "seed version must be a stable supported release");
      array(entry.manifestFields, `${entry.name}.manifestFields`, ["dependencies", "peerDependencies", "optionalDependencies"]);
      array(entry.featureRoles, `${entry.name}.featureRoles`, roles);
      array(entry.repositoryRoles, `${entry.name}.repositoryRoles`, [...roles, "entrypoint"]);
      array(entry.repositoryNodes, `${entry.name}.repositoryNodes`, skeleton.filter((node) => node.owner === "repository").map((node) => node.nodeId));
      if (!entry.manifestFields.length) fail(entry.name, "requires at least one runtime manifest field");
      for (const [role, modules] of Object.entries(entry.featureModuleRoles ?? {})) {
        if (!entry.featureRoles.some((value) => value === role)) fail(entry.name, "module restrictions require an allowed role");
        array(modules, `${entry.name}.featureModuleRoles`, Object.keys(architectureCatalog.modules));
      }
    }
  }
  const visiting = new Set(), visited = new Set();
  const visit = (id: string) => {
    if (visiting.has(id)) fail(id, "integration dependency cycle");
    if (visited.has(id)) return;
    visiting.add(id);
    value.integrations[id].requires.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  };
  Object.keys(value.integrations).forEach(visit);
  return value;
}

/** Resolve integrations from architectural decisions; installed packages never activate one. */
export function resolveLibraryIntegrations(
  reference: ReferenceArchitecture, { catalog: definitions = catalog }: { catalog?: LibraryIntegrationCatalog } = {},
): ResolvedLibraryIntegration[] {
  const active = Object.entries(definitions.integrations).filter(([, definition]) =>
    reference.decisionRecord.some((record) => record.id === definition.decision &&
      record.active && record.value === definition.value));
  const ids = new Set(active.map(([id]) => id));
  const owner = reference.nodes.find((node) => node.role === "feature")?.owner;
  return active.map(([id, definition]) => {
    for (const required of definition.requires) {
      if (!ids.has(required)) throw new TypeError(`Library integration "${id}" requires "${required}" in the same architectural scope.`);
    }
    for (const conflict of definition.conflicts) {
      if (ids.has(conflict)) throw new TypeError(`Library integrations "${id}" and "${conflict}" cannot own the same architectural scope.`);
    }
    return { ...definition, id, owner: definition.scope === "repository" ? "repository" : owner! };
  });
}

function acceptsBinding(name: string, react: boolean): boolean {
  return react || !["@xstate/react", "@tanstack/react-query"].includes(name);
}

/** Runtime manifests and seed proposals use the same headless selection
 * as the import evaluator. React bindings are a separate choice. */
export function resolvePortableIntegrations(scope: PortableScope): ResolvedLibraryIntegration[] {
  if (!scope.reference || !scope.portable) return [];
  const react = scope.portable.extensions.react;
  return resolveLibraryIntegrations(scope.reference).map((integration) => ({
    ...integration, packages: integration.packages.filter(({ name }) => acceptsBinding(name, react)),
  }));
}

/** Deterministic dependency contributions for the React application seed. */
export function collectLibraryIntegrationDependencies(
  references: readonly ReferenceArchitecture[], options: { catalog?: LibraryIntegrationCatalog } = {},
): { [k: string]: string; } {
  return dependencyVersions(references.flatMap((reference) => resolveLibraryIntegrations(reference, options)));
}

export function collectPortableDependencies(scopes: readonly PortableScope[]): Record<string, string> {
  return dependencyVersions(scopes.flatMap(resolvePortableIntegrations));
}

function dependencyVersions(integrations: readonly ResolvedLibraryIntegration[]) {
  const dependencies: Record<string, string> = {};
  for (const integration of integrations) {
    for (const entry of integration.packages) {
      if (!entry.manifestFields.includes("dependencies")) continue;
      if (dependencies[entry.name] && dependencies[entry.name] !== entry.version) {
        throw new TypeError(`Library integrations require conflicting seed versions of "${entry.name}". Resolve the catalog versions before generating the project.`);
      }
      dependencies[entry.name] = entry.version;
    }
  }
  return Object.fromEntries(Object.entries(dependencies).sort(([left], [right]) => left.localeCompare(right)));
}

/** Resolve a feature-layered integration file to the declared node that owns it. */
export function resolveLibraryIntegrationNode(nodes: readonly ArchitectureReferenceNode[], relative: string): ArchitectureReferenceNode | null {
  return resolveArchitecturePath({ profile: "feature-layered", version: 2, nodes }, relative, "file").node;
}

type Boundaries = Parameters<typeof resolveLibraryIntegrationNode>[0];
type Definition = ResolvedLibraryIntegration["packages"][number];
export interface IntegrationSelection {
  integration: Omit<ResolvedLibraryIntegration, "owner">;
  repositoryNodes: Boundaries;
  repositoryActive: boolean;
  features: Record<string, { nodes: Boundaries; active: boolean; value: string }>;
  activeFeatures: readonly string[];
}

function allowedFor(definition: Definition, feature: string | null, node: ReturnType<typeof resolveLibraryIntegrationNode>, integrationSettings: IntegrationSelection) {
  if (!node) return false;
  if (feature) return definition.featureRoles.some((role) => role === node.role) &&
    (!definition.featureModuleRoles?.[node.role] || definition.featureModuleRoles[node.role].some((module) => module === node.module));
  return definition.repositoryRoles.some((role) => role === node.role) && integrationSettings.repositoryNodes.some((boundary) =>
    definition.repositoryNodes.includes(boundary.nodeId) && (node.path === boundary.path || node.path.startsWith(`${boundary.path}/`)));
}

function allowedLocations(definition: Definition, state: IntegrationSelection) {
  const feature = definition.featureRoles.map((role) => {
    const modules = definition.featureModuleRoles?.[role];
    return modules ? `feature ${role} in module ${modules.join(" or ")}` : `feature ${role}`;
  });
  const repository = state.repositoryNodes.filter((node) => definition.repositoryNodes.includes(node.nodeId))
    .map((node) => `${node.role} at ${node.path}`);
  return [...feature, ...repository].join("; ");
}

/** Assess a static package edge against all choices for its actual source
 * owner. A source-only declaration has no layer constraint to establish. */
export function evaluateLibraryImport(
  integrations: readonly IntegrationSelection[], specifier: string, relative: string, feature: string | null,
  { portable, sourceOnly, react, layers }: { portable: boolean; sourceOnly: boolean; react: boolean; layers?: PortableScope["layers"] },
): { ruleId: "BOUNDARY-024" | "BOUNDARY-025"; data: Record<string, string> } | null {
  const matches = integrations.flatMap((state) => {
    const integration = state.integration;
    const definition = integration.packages.find(({ name }) => specifier === name || specifier.startsWith(`${name}/`));
    if (!definition) return [];
    const featureState = feature ? state.features[feature] : null;
    const node = resolveLibraryIntegrationNode(feature ? featureState?.nodes ?? [] : state.repositoryNodes, relative);
    const selected = feature ? featureState?.active : state.repositoryActive || !portable && state.activeFeatures.length > 0;
    const active = selected && acceptsBinding(definition.name, react);
    return [{ state, integration, definition, featureState, node, active }];
  });
  if (!matches.length) return null;
  const activeMatches = matches.filter((entry) => entry.active);
  // Shared packages can serve several selected integrations. A valid active
  // owner is sufficient; otherwise report the precise failed requirement.
  if (activeMatches.some(({ definition, node, state }) =>
    sourceOnly || allowedFor(definition, feature, node, state))) return null;
  const { integration, featureState, node } = activeMatches[0] ?? matches[0];
  const locations = (activeMatches.length ? activeMatches : matches)
    .map((entry) => allowedLocations(entry.definition, entry.state)).filter(Boolean);
  const data = {
    featureName: feature ?? "", packageName: specifier, file: relative,
    role: node?.role ?? Object.entries(layers ?? {}).find(([, root]) => relative.startsWith(root + "/"))?.[0] ?? "unrecognized",
    decision: integration.decision,
    value: featureState?.value ?? "none", option: integration.value,
    allowed: [...new Set(locations)].join("; "),
  };
  return { ruleId: activeMatches.length ? "BOUNDARY-025" : "BOUNDARY-024", data };
}
