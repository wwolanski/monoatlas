import { isArray } from "#src/features/architecture/domain/array-validation.js";
import { skeleton } from "#src/features/architecture/domain/catalog-data.js";
import { validateExtensionObligations } from "#src/features/architecture/domain/extension-obligations.js";
import { libraryIntegrationCatalog, validateLibraryIntegrationCatalog } from "#src/features/architecture/domain/library-integrations.js";
import type {
  ArchitectureDecisionCatalog, ArchitectureDecisionOption, ArchitectureNodeContribution,
  ArchitectureRequirement, SemanticIdentity,
} from "#src/features/architecture/domain/model.types.js";
import { validatePolicyEffectDefinitions } from "#src/features/architecture/domain/policy-effect-definitions.js";
import { validateStateContracts } from "#src/features/architecture/domain/state-contracts.js";

type Failure = (field: string, message: string) => never;

const LAYERS = ["domain", "application", "infrastructure", "ui", "composition"];
function validateSeedSelection(node: ArchitectureNodeContribution, field: string, fail: Failure, independent = false) {
  if (node.seedSelection === undefined) return;
  if (!["area", "file"].includes(node.seedSelection)) fail(field, "seedSelection must be area or file");
  if (node.presence !== "optional") fail(field, "seedSelection requires optional presence");
  if (node.seedSelection === "file" && (node.kind !== "file" || node.contentKind !== "starter")) {
    fail(field, "file seedSelection requires an optional starter file");
  }
  if (node.seedSelection === "area" && (!independent || node.owner !== "repository" ||
      (node.kind ?? "directory") !== "directory" || node.contentKind !== "structural" ||
      ["source", "features", "packages", "tests"].includes(node.role))) {
    fail(field, "area seedSelection requires an independent repository skeleton directory; architecture contributions and roots have their own controls");
  }
}

function validateContentKind(node: ArchitectureNodeContribution, field: string, fail: Failure) {
  if (node.uiRole !== undefined && (node.role !== "ui" || !["components", "hooks", "model", "mapper", "formatter"].includes(node.uiRole))) {
    fail(field, "uiRole requires a UI node and a components, hooks, model, mapper or formatter responsibility");
  }
  if (node.responsibility !== undefined && (typeof node.responsibility !== "string" || !node.responsibility.trim())) {
    fail(field, "responsibility must be a non-empty string");
  }
  if (!["structural", "base", "starter", "example"].includes(node.contentKind)) fail(field, "must declare structural, base, starter, or example contentKind");
  if (node.kind === "file" && !["base", "starter", "example"].includes(node.contentKind)) fail(field, "file contentKind must be base, starter, or example");
  if (node.kind !== "file" && ["base", "starter"].includes(node.contentKind)) fail(field, "base and starter contentKind only apply to files");
  if (node.contentKind === "base" && node.presence !== "required") fail(field, "base files must be required by the active architecture contract");
  if (["starter", "example"].includes(node.contentKind) && node.presence !== "optional") fail(field, "starter and example content must remain optional");
  if (node.kind === "file" &&
      (typeof node.templateId !== "string" || !Number.isInteger(node.templateVersion) || node.templateVersion! < 1)) {
    fail(field, "generated files must declare a versioned template");
  }
}

function validateNode(node: ArchitectureNodeContribution, field: string, fail: Failure) {
  validateSeedSelection(node, field, fail);
  if (typeof node.path !== "string" || node.path.split("/").some((part) => !part || part === "." || part === "..") || node.path.includes("\\")) {
    fail(field, "node paths must be normalized structural paths without parent traversal");
  }
  if (node.kind !== undefined && !["file", "directory"].includes(node.kind)) fail(field, "unknown node kind");
  if (node.inheritRules !== undefined && typeof node.inheritRules !== "boolean") fail(field, "inheritRules must be a boolean");
  if (node.presence !== undefined && !["required", "optional", "illustrative"].includes(node.presence)) fail(field, "unknown node presence");
  for (const key of ["open", "allowFiles"] as const) {
    if (node[key] !== undefined && typeof node[key] !== "boolean") fail(field, `${key} must be a boolean`);
    if (node.kind === "file" && node[key] === true) fail(field, `${key} only applies to directory children`);
  }
  if (node.kind !== "file" && node.open !== false && node.allowFiles === false) {
    fail(field, "open directories permit implementation files; use a closed directory to limit direct files");
  }
  if (node.requirement !== undefined && (node.kind !== "file" || node.requirement !== "exact")) {
    fail(field, "catalog file contributions use exact path requirements; feature entrypoint alternatives belong to the profile boundary");
  }
  if (typeof node.nodeId !== "string" || !/^[a-z][a-z0-9.-]*$/.test(node.nodeId)) fail(field, "must declare a stable nodeId");
  if (!["repository", "feature"].includes(node.owner)) fail(field, "must declare repository or feature ownership");
  validateContentKind(node, field, fail);
  if (node.markerTemplateId !== undefined && (node.kind !== "directory" || !Number.isInteger(node.markerTemplateVersion) || node.markerTemplateVersion! < 1)) {
    fail(field, "directory marker metadata requires a directory and a positive template version");
  }
  const anchor = node.path.match(/^\{([^}]+)\}(?:\/|$)/)?.[1] ?? "";
  const appBoundary = node.owner === "repository" && node.path.startsWith("{source}/app/")
    ? node.path.startsWith("{source}/app/state/") || node.path === "{source}/app/state" ? "state"
      : (node.path === "{source}/app/hooks" || node.path.startsWith("{source}/app/hooks/")) ||
        node.path.startsWith("{source}/app/providers/") || node.path === "{source}/app/layout" || node.path.startsWith("{source}/app/layout/") ? "ui" : null
    : null;
  const layer = LAYERS.includes(anchor) ? anchor
    : ["writeUseCases", "outboundPorts"].includes(anchor) ? "application"
    : anchor === "outboundAdapters" ? "infrastructure"
    : node.path === "{source}/shared/http" || node.path.startsWith("{source}/shared/http/") ? "infrastructure"
      : node.path === "{source}/shared/ui" || node.path.startsWith("{source}/shared/ui/") ? "ui" : appBoundary;
  if (!layer) fail(field, "contributions must use a supported layer anchor, shared HTTP or a classified repository app boundary; add import classification before introducing another boundary");
  if (node.role !== layer && !(node.role === "state" && layer !== "domain")) {
    fail(field, `node role "${node.role}" does not match its ${layer} import boundary`);
  }
}

export function extensionRequirements(definition: { readonly requires?: ArchitectureRequirement }): string[] {
  return typeof definition.requires === "string" ? [definition.requires] : [...(definition.requires ?? [])];
}

/** Validate authored references before resolving any user configuration. */
export function validateArchitectureCatalog(
  catalog: ArchitectureDecisionCatalog, { ruleIds }: { ruleIds?: Iterable<string> } = {},
): { extensionOrder: string[]; } {
  const fail: Failure = (field, message) => { throw new TypeError(`Architecture catalog ${field}: ${message}`); };
  const registeredRules = ruleIds === undefined ? null : new Set(ruleIds);
  const modules = Object.keys(catalog.modules);
  const extensions = Object.keys(catalog.extensions);
  const policies = Object.keys(catalog.policies);
  const decisions = Object.keys(catalog.decisions);
  const knownNodeIds = new Set([
    ...skeleton,
    ...Object.values(catalog.sharedNodes ?? {}),
    ...Object.values(catalog.extensions).flatMap((extension) => extension.nodes ?? []),
    ...Object.values(catalog.decisions).flatMap((decision) => [
      ...(decision.nodes ?? []),
      ...Object.values(decision.options).flatMap((option) => option.nodes ?? []),
    ]),
    ...Object.values(catalog.examples ?? {}).flatMap((example) => example.nodes ?? []),
  ].map((node) => node.nodeId).filter((nodeId) => typeof nodeId === "string"));
  validatePolicyEffectDefinitions(catalog, { ruleIds });
  for (const node of skeleton) {
    validateSeedSelection(node, `skeleton.${node.nodeId}`, fail, true);
    validateContentKind(node, `skeleton.${node.nodeId}`, fail);
  }
  const starterAreas = skeleton.filter((node) => node.seedSelection === "area").map((node) => node.nodeId);
  if (catalog.version !== 3) fail("version", "must be 3");
  const identity = (value: SemanticIdentity, field: string) => {
    if (!value || typeof value.icon !== "string" || !/^[a-z][a-z0-9-]*$/.test(value.icon) || typeof value.color !== "string" || !/^[a-z][a-z0-9-]*$/.test(value.color)) {
      fail(field, "must declare a semantic icon and color");
    }
  };
  const refs = (values: readonly (string | undefined)[], allowed: readonly string[], field: string) => {
    if (!isArray(values)) fail(field, "must be an array of references");
    if (new Set(values).size !== values.length) fail(field, "contains duplicate references");
    for (const id of values) if (id === undefined || !allowed.includes(id)) fail(field, `unknown reference "${id}"`);
  };
  const choiceRequirements = (definition: Pick<ArchitectureDecisionOption, "requiresDecisions">, field: string) => {
    for (const [id, values] of Object.entries(definition.requiresDecisions ?? {})) {
      if (!catalog.decisions[id]) fail(field, `unknown required decision "${id}"`);
      refs(values, Object.keys(catalog.decisions[id].options), `${field}.requiresDecisions.${id}`);
      if (!values.length) fail(field, "decision requirements must allow at least one value");
    }
  };
  for (const [id, node] of Object.entries(catalog.sharedNodes ?? {})) {
    validateNode(node, `sharedNodes.${id}`, fail);
    if (node.nodeId !== id || node.kind === "file") fail(`sharedNodes.${id}`, "shared parents must identify one directory");
    refs([node.module], modules, `sharedNodes.${id}.module`);
  }
  if (!catalog.configurationCategories || typeof catalog.configurationCategories !== "object" || isArray(catalog.configurationCategories)) {
    fail("configurationCategories", "must be an ordered category record");
  }
  const categorizedModules = [];
  const categorizedStarterAreas = [];
  for (const [id, category] of Object.entries(catalog.configurationCategories)) {
    const field = `configurationCategories.${id}`;
    if (!category || typeof category !== "object" || isArray(category)) fail(field, "must be a category record");
    if (typeof category.label !== "string" || !category.label.trim()) fail(`${field}.label`, "must be a non-empty string");
    if (typeof category.description !== "string" || !category.description.trim()) fail(`${field}.description`, "must be a non-empty string");
    identity(category.identity, `${field}.identity`);
    refs(category.modules, modules, `${field}.modules`);
    refs(category.starterAreas, starterAreas, `${field}.starterAreas`);
    categorizedModules.push(...category.modules);
    categorizedStarterAreas.push(...category.starterAreas);
  }
  for (const module of modules) {
    const count = categorizedModules.filter((candidate) => candidate === module).length;
    if (count !== 1) fail("configurationCategories", `module "${module}" must belong to exactly one category`);
  }
  for (const area of starterAreas) {
    if (categorizedStarterAreas.filter((candidate) => candidate === area).length !== 1) {
      fail("configurationCategories", `starter area "${area}" must belong to exactly one category`);
    }
  }
  const contribution = (definition: Partial<ArchitectureDecisionOption>, field: string, owner: string, affected: readonly string[] = [owner]) => {
    refs(extensionRequirements(definition), extensions, `${field}.requires`);
    refs(definition.policies ?? [], policies, `${field}.policies`);
    refs(definition.requiresLayers ?? [], LAYERS, `${field}.requiresLayers`);
    refs(affected, modules, `${field}.affects`);
    choiceRequirements(definition, field);
    refs(definition.requiresNodes ?? [], Object.keys(catalog.sharedNodes ?? {}), `${field}.requiresNodes`);
    for (const id of definition.requiresNodes ?? []) {
      if (!affected.includes(catalog.sharedNodes[id].module!)) fail(field, `shared parent "${id}" is outside declared effects`);
    }
    for (const node of definition.nodes ?? []) {
      validateNode(node, `${field}.nodes`, fail);
      if (node.module && !affected.includes(node.module)) fail(`${field}.nodes`, `module "${node.module}" is outside the declared effects`);
      refs(extensionRequirements(node), extensions, `${field}.nodes.requires`);
    }
    const flowIds = new Set();
    for (const flow of definition.flows ?? []) {
      if (flowIds.has(flow.id)) fail(`${field}.flows`, `duplicate flow "${flow.id}"`);
      flowIds.add(flow.id);
      refs([...new Set([flow.from, ...(flow.via ? [flow.via] : []), flow.to])], modules, `${field}.flows.${flow.id}`);
      if (!["event", "dependency"].includes(flow.kind)) fail(`${field}.flows.${flow.id}`, "unknown flow kind");
      refs(extensionRequirements(flow), extensions, `${field}.flows.${flow.id}.requires`);
      for (const endpoint of [flow.from, flow.via, flow.to].filter((part) => !!part)) {
        if (!affected.includes(endpoint!)) fail(`${field}.flows.${flow.id}`, `endpoint "${endpoint}" is outside the declared effects`);
      }
    }
  };
  for (const [id, module] of Object.entries(catalog.modules)) {
    identity(module.identity, `modules.${id}.identity`);
    if (module.extension && !extensions.includes(module.extension)) fail(`modules.${id}`, `unknown extension "${module.extension}"`);
    if (!["repository", "feature"].includes(module.scope)) fail(`modules.${id}`, "unknown scope");
  }
  for (const [id, policy] of Object.entries(catalog.policies)) {
    refs(policy.modules, modules, `policies.${id}.modules`);
    if (policy.nodeIds !== undefined) {
      if (!isArray(policy.nodeIds) || !policy.nodeIds.length) fail(`policies.${id}.nodeIds`, "must select at least one known nodeId");
      refs(policy.nodeIds, [...knownNodeIds], `policies.${id}.nodeIds`);
      if (policy.checks.some((check) => check.kind !== "review")) {
        fail(`policies.${id}.nodeIds`, "nodeId selectors are limited to review-only policies");
      }
    }
    if (!policy.checks.length) fail(`policies.${id}`, "must describe at least one check or review obligation");
    for (const check of policy.checks) {
      if (!["structure", "imports", "mechanism", "responsibility", "review"].includes(check.kind)) fail(`policies.${id}.checks`, "unknown check kind");
      if (!isArray(check.rules) || check.rules.some((rule) => !/^[A-Z]+-\d{3}$/.test(rule))) fail(`policies.${id}.checks`, "invalid rule references");
      if (registeredRules) for (const rule of check.rules) if (!registeredRules.has(rule)) fail(`policies.${id}.checks`, `unregistered rule "${rule}"`);
      if (check.kind === "review" ? check.rules.length !== 0 : check.rules.length === 0) fail(`policies.${id}.checks`, "executable checks require rules; review obligations must not claim executable coverage");
    }
  }
  for (const [id, extension] of Object.entries(catalog.extensions)) {
    refs([extension.module], modules, `extensions.${id}.module`);
    const module = catalog.modules[extension.module];
    if (module.extension !== id || module.scope !== extension.scope) fail(`extensions.${id}.module`, "extension and owner module must reference each other and share their scope");
    identity(extension.identity, `extensions.${id}.identity`);
    contribution(extension, `extensions.${id}`, extension.module);
  }
  validateExtensionObligations(extensions, undefined, registeredRules);
  for (const [id, decision] of Object.entries(catalog.decisions)) {
    identity(decision.identity, `decisions.${id}.identity`);
    refs([decision.module], modules, `decisions.${id}.module`);
    if (catalog.modules[decision.module].scope !== decision.scope) fail(`decisions.${id}`, "owner module and decision scopes differ");
    if (!Object.hasOwn(decision.options, decision.default)) fail(`decisions.${id}.default`, "unknown option");
    contribution(decision, `decisions.${id}`, decision.module, decision.affects ?? [decision.module]);
    for (const [value, option] of Object.entries(decision.options)) {
      identity(option.identity, `decisions.${id}.options.${value}.identity`);
      contribution(option, `decisions.${id}.options.${value}`, decision.module, option.affects ?? decision.affects ?? [decision.module]);
    }
  }
  for (const [id, blueprint] of Object.entries(catalog.blueprints)) {
    refs(blueprint.featureOverrides, decisions.filter((key) => catalog.decisions[key].scope === "feature"), `blueprints.${id}.featureOverrides`);
    refs(blueprint.extensionOverrides, extensions, `blueprints.${id}.extensionOverrides`);
    refs(blueprint.policies ?? [], policies, `blueprints.${id}.policies`);
    refs(Object.keys(blueprint.decisions), decisions, `blueprints.${id}.decisions`);
    refs(Object.keys(blueprint.extensions), extensions, `blueprints.${id}.extensions`);
    for (const key of decisions) if (!Object.hasOwn(catalog.decisions[key].options, blueprint.decisions[key])) fail(`blueprints.${id}.decisions.${key}`, "must select a known option");
    for (const key of extensions) if (typeof blueprint.extensions[key] !== "boolean") fail(`blueprints.${id}.extensions.${key}`, "must select a boolean");
  }
  for (const [id, preset] of Object.entries(catalog.presets ?? {})) {
    const field = `presets.${id}`;
    refs([id], modules, `${field}.module`);
    if (preset.module !== id || preset.scope !== "feature" || catalog.modules[id].scope !== "feature") fail(field, "presets belong to one feature-scoped owner module");
    if (!Number.isInteger(preset.version) || preset.version < 1) fail(field, "preset semantics require a positive integer version");
    refs(extensionRequirements(preset), extensions, `${field}.requires`);
    const extension = catalog.modules[id].extension;
    if (extension && !extensionRequirements(preset).includes(extension)) fail(field, "preset must require its owner's extension without enabling it");
    if (!preset.options || !Object.keys(preset.options).length) fail(field, "must declare preset options");
    for (const [name, option] of Object.entries(preset.options)) {
      if (!option.decisions || !Object.keys(option.decisions).length) fail(`${field}.${name}`, "must select concrete decisions");
      refs(Object.keys(option.decisions), decisions, `${field}.${name}.decisions`);
      for (const [key, value] of Object.entries(option.decisions)) {
        const decision = catalog.decisions[key];
        if (decision.module !== id || decision.scope !== "feature") fail(`${field}.${name}.${key}`, "preset decisions must belong to its owner and feature scope");
        if (!Object.hasOwn(decision.options, value)) fail(`${field}.${name}.${key}`, "unknown decision option");
      }
    }
  }
  const exampleNodeIds = new Set();
  for (const [id, example] of Object.entries(catalog.examples ?? {})) {
    const field = `examples.${id}`;
    identity(example.identity, `${field}.identity`);
    refs(extensionRequirements(example), extensions, `${field}.requires`);
    choiceRequirements(example, field);
    if (example.owner !== "feature" || !isArray(example.nodes) ||
        (!example.nodes.length && !example.integration)) fail(field, "must declare feature-owned nodes or a runtime integration example");
    if (example.integration) {
      const integration = libraryIntegrationCatalog.integrations[example.integration];
      if (!integration || integration.seed?.example !== id) {
        fail(field, "runtime example must match its integration adapter");
      }
    }
    for (const node of example.nodes) {
      validateNode(node, `${field}.nodes`, fail);
      if (node.contentKind !== "example" || node.exampleSet !== id) fail(`${field}.nodes`, "example nodes must identify their example set");
      if (node.kind === "file" && !/^_.+\.example\.[^.]+$/.test(node.path.split("/").at(-1) ?? "")) {
        fail(`${field}.nodes`, "example filenames must use _<scenario-artifact>.example.<extension>; declare the set identity in exampleSet");
      }
      if (exampleNodeIds.has(node.nodeId)) fail(`${field}.nodes`, `duplicate example nodeId "${node.nodeId}"`);
      exampleNodeIds.add(node.nodeId);
    }
    for (const entry of example.publicExports ?? []) {
      const exportField = `${field}.publicExports`;
      if (!entry || typeof entry !== "object" || isArray(entry)) fail(exportField, "must be a public export record");
      for (const key of Object.keys(entry)) if (!["nodeId", "name", "targetNodeId", "requires", "runtimeView"].includes(key)) fail(exportField, `unknown field "${key}"`);
      if (entry.runtimeView !== undefined && typeof entry.runtimeView !== "boolean") fail(exportField, "runtimeView must be a boolean");
      if (typeof entry.nodeId !== "string" || !/^[a-z][a-z0-9.-]*$/.test(entry.nodeId)) fail(exportField, "must identify a stable public-entry node");
      if (typeof entry.name !== "string" || !/^[A-Za-z_$][\w$]*$/.test(entry.name)) fail(`${field}.publicExports`, "must declare named exports");
      if (!example.nodes.some((node) => node.nodeId === entry.targetNodeId && node.kind === "file")) fail(`${field}.publicExports`, "targetNodeId must identify an example file");
      if (entry.requires !== undefined) refs(entry.requires, extensions, `${field}.publicExports.requires`);
    }
  }
  for (const [index, dependency] of (catalog.generationDependencies ?? []).entries()) {
    const field = `generationDependencies.${index}`;
    if (!dependency.when || typeof dependency.when.enabled !== "boolean" || typeof dependency.when.value !== "string") fail(field, "must declare an extension and decision condition");
    refs([dependency.when.extension], extensions, `${field}.when.extension`);
    refs([dependency.when.decision], decisions, `${field}.when.decision`);
    refs([dependency.when.value], Object.keys(catalog.decisions[dependency.when.decision].options), `${field}.when.value`);
    choiceRequirements(dependency.when, `${field}.when`);
    if (!dependency.requires || typeof dependency.requires.nodeId !== "string" || !["repository", "feature"].includes(dependency.requires.owner)) fail(field, "must identify a required seed node");
    const nodes = [...skeleton, ...Object.values(catalog.extensions).flatMap((extension) => extension.nodes),
      ...Object.values(catalog.decisions).flatMap((decision) => Object.values(decision.options).flatMap((option) => option.nodes))];
    if (!nodes.some((node) => node.nodeId === dependency.requires.nodeId && node.owner === dependency.requires.owner)) {
      fail(`${field}.requires`, "must reference a known seed node with matching ownership");
    }
    if (typeof dependency.message !== "string" || !dependency.message) fail(field, "must explain the generation dependency");
  }
  const order: string[] = [];
  const visiting = new Set();
  const visited = new Set();
  function visit(id: string) {
    if (visiting.has(id)) fail(`extensions.${id}.requires`, "contains a dependency cycle");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of extensionRequirements(catalog.extensions[id])) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    order.push(id);
  }
  extensions.forEach(visit);
  validateLibraryIntegrationCatalog(libraryIntegrationCatalog, { architectureCatalog: catalog, ruleIds });
  validateStateContracts(catalog, fail);
  return { extensionOrder: order };
}
