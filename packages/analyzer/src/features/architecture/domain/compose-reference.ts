import { skeleton } from "#src/features/architecture/domain/catalog-data.js";
import { architectureDecisionCatalog, resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
import type {
  ArchitectureDecisionOption, ArchitectureNodeContribution, ArchitectureOrigin,
  DecisionArchitectureReferenceNode, NormalizedArchitecture, PolicyEffectSelector, ReferenceArchitecture,
} from "#src/features/architecture/domain/model.types.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { evaluatePortAdapterEffect, hasPortAdapterPolicyEvaluator } from "#src/features/architecture/domain/port-adapter-contract.js";
import { resolveArchitectureEffects } from "#src/features/architecture/domain/resolve-effects.js";
import { applyStateContracts } from "#src/features/architecture/domain/state-contracts.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

type MutableNode = { -readonly [K in keyof DecisionArchitectureReferenceNode]: DecisionArchitectureReferenceNode[K] };

export function composeReferenceArchitecture(
  { architecture, source, features, packages, tests, featureName }: { architecture: NormalizedArchitecture; source: string; features: string; packages: string | null; tests: string | null; featureName: string },
): ReferenceArchitecture {
  const feature = `${features}/${featureName}`;
  const anchors: Record<string, string | null> = { source, features, packages, tests, feature, featureName,
    ...Object.fromEntries(Object.entries(architecture.layers).map(([role, name]) => [role, `${feature}/${name}`])) };
  const { decisionRecord, extensionRecord, presetRecord } = resolveArchitectureSelections(architecture, featureName);
  const enabled = Object.fromEntries(extensionRecord.map((entry) => [entry.id, entry.enabled]));
  const nodes = new Map<string, MutableNode>();
  const sharedOrigins = new Map<string, ArchitectureOrigin[]>();
  function requireSharedNodes(definition: Pick<ArchitectureDecisionOption, "requiresNodes">, provenance: ArchitectureOrigin) {
    for (const id of definition.requiresNodes ?? []) {
      const origins = sharedOrigins.get(id) ?? [];
      origins.push(provenance);
      sharedOrigins.set(id, origins);
    }
  }
  function contribute(definition: ArchitectureNodeContribution, provenance: ArchitectureOrigin) {
    if (extensionRequirements(definition).some((id) => !enabled[id])) return;
    let omitted = false;
    const path = definition.path.replace(/\{([^}]+)\}/g, (_, anchor: string) => {
      if (!Object.hasOwn(anchors, anchor)) throw new TypeError(`Unknown structural anchor "${anchor}"`);
      if (anchors[anchor] === null) omitted = true;
      return anchors[anchor] ?? "";
    });
    if (omitted) return;
    if (nodes.has(path)) throw new TypeError(`Architecture contributions collide at "${path}"`);
    if (definition.responsibility === "write-use-cases") anchors.writeUseCases = path;
    const fields = { ...definition, owner: String(definition.owner) };
    delete fields.requires;
    if (typeof fields.nodeId !== "string" || !["repository", "feature"].includes(fields.owner) || !["structural", "base", "starter", "example"].includes(fields.contentKind)) {
      throw new TypeError(`Architecture contribution "${path}" must declare nodeId, owner, and contentKind`);
    }
    fields.owner = fields.owner === "feature" ? featureName : "repository";
    const originModule = "module" in provenance ? provenance.module : undefined;
    const kind = fields.kind ?? "directory";
    const presence = fields.presence ?? "optional";
    const open = kind === "directory" && (fields.open ?? true);
    nodes.set(path, { ...fields, path, kind, presence, open, allowFiles: kind === "directory" && (fields.allowFiles ?? open),
      ...(kind === "file" ? { requirement: fields.requirement ?? "exact" } : {}),
      ...(fields.module || originModule ? { module: fields.module ?? originModule } : {}),
      required: presence === "required", coverage: fields.coverage ?? "enforced",
      rules: [...new Set([
        "STRUCTURE-003",
        ...(fields.requirement === "feature-entrypoint" ? ["STRUCTURE-005"] : presence === "required" ? ["STRUCTURE-004"] : []),
        ...(kind === "directory" && !open ? ["STRUCTURE-006"] : []),
        ...(fields.role === "feature" ? ["STRUCTURE-005", "STRUCTURE-007"] : []),
        ...(fields.role === "assets" ? ["PLACEMENT-003"] : []),
        ...(fields.rules ?? []),
      ])], provenance: [provenance], policyIds: [] });
  }
  const blueprintOrigin: ArchitectureOrigin = { kind: "blueprint", id: architecture.blueprint, scope: "repository", owner: "repository", source: "blueprint" };
  for (const node of skeleton) contribute(node, blueprintOrigin);
  function requireLayers(definition: Pick<ArchitectureDecisionOption, "requiresLayers">, provenance: ArchitectureOrigin) {
    for (const role of definition.requiresLayers ?? []) {
      const node = nodes.get(anchors[role]!)!;
      node.required = true;
      node.presence = "required";
      node.provenance.push(provenance);
    }
  }
  for (const entry of extensionRecord) {
    if (!entry.enabled) continue;
    const definition = architectureDecisionCatalog.extensions[entry.id];
    const provenance: ArchitectureOrigin = { kind: "extension", ...entry };
    requireSharedNodes(definition, provenance);
    requireLayers(definition, provenance);
    for (const node of definition.nodes) contribute(node, provenance);
  }
  for (const entry of decisionRecord) {
    if (!entry.active) continue;
    const definition = architectureDecisionCatalog.decisions[entry.id];
    const provenance: ArchitectureOrigin = { kind: "decision", ...entry };
    requireSharedNodes(definition.options[entry.value], provenance);
    requireLayers(definition.options[entry.value], provenance);
    for (const node of definition.options[entry.value].nodes) contribute(node, provenance);
  }
  // Shared structural parents have one authored owner even when several modules
  // require them. Keep every origin without merging independent definitions.
  for (const [id, origins] of sharedOrigins) {
    const definition = architectureDecisionCatalog.sharedNodes[id];
    contribute(definition, origins[0]);
    const path = definition.path.replace(/\{([^}]+)\}/g, (_, anchor: string) => anchors[anchor]!);
    nodes.get(path)!.provenance = origins;
  }
  const pathsById = new Map([...nodes.values()].map(({ nodeId, path }) => [nodeId, path]));
  anchors.outboundPorts = pathsById.get("feature.ports-out-dir") ?? pathsById.get("feature.ports-dir") ?? null;
  anchors.outboundAdapters = pathsById.get("feature.adapters-out-dir") ?? pathsById.get("feature.adapters-dir") ?? null;
  for (const [setId, definition] of Object.entries(architectureDecisionCatalog.examples ?? {})) {
    if (extensionRequirements(definition).some((id) => !enabled[id])) continue;
    if (Object.entries(definition.requiresDecisions ?? {}).some(([id, values]) =>
      !decisionRecord.some((entry) => entry.id === id && entry.active && values.includes(entry.value)))) continue;
    for (const node of definition.nodes) contribute(node, { kind: "example", id: setId, scope: "feature", owner: featureName, source: "catalog" });
  }
  for (const node of nodes.values()) {
    const parent = node.path.slice(0, node.path.lastIndexOf("/"));
    if (node.path !== source && node.path !== packages && node.path !== tests && !nodes.has(parent)) {
      throw new TypeError(`Architecture contribution "${node.path}" has no declared parent`);
    }
  }
  // A required base file must not disappear with an optional technical parent.
  // Feature existence remains the enclosing condition for feature-local contracts.
  for (const node of nodes.values()) {
    if (node.kind !== "file" || node.contentKind !== "base") continue;
    let parent = nodes.get(node.path.slice(0, node.path.lastIndexOf("/")));
    while (parent && parent.role !== "feature") {
      parent.required = true;
      parent.presence = "required";
      parent = nodes.get(parent.path.slice(0, parent.path.lastIndexOf("/")));
    }
  }
  const resolvedNodes = [...nodes.values()];
  applyStateContracts(architectureDecisionCatalog, resolvedNodes, decisionRecord);
  const effects = resolveArchitectureEffects({ architecture, featureName, decisionRecord, extensionRecord, nodes: resolvedNodes });
  const metadata = resolvePolicyEffectMetadata(architectureDecisionCatalog, [{ profile: architecture.profile, version: 2,
    architecture, nodes: resolvedNodes, decisionRecord, extensionRecord, presetRecord, ...effects }]);
  // Local declarations define check scope. Policy modules describe cooperation,
  // not the source/target boundaries to which each executable rule applies.
  for (const node of [...resolvedNodes].sort((a, b) => a.path.split("/").length - b.path.split("/").length)) {
    const parent = nodes.get(node.path.slice(0, node.path.lastIndexOf("/")));
    const inherited = node.inheritRules !== false && parent?.owner === node.owner ? parent.rules : [];
    node.rules = [...new Set([...node.rules, ...inherited])];
  }
  // Effect checks are attached after inheritance so activation cannot reorder
  // rules declared by the structural tree.
  for (const effect of metadata.effects) {
    const portAdapterEffect = hasPortAdapterPolicyEvaluator(effect.definitionId);
    if (effect.applicability !== "applicable" || effect.scope !== "feature" ||
        effect.kind !== "dependency-access" && !portAdapterEffect) continue;
    const ruleIds = effect.checks.map(({ rule }) => rule);
    if (!ruleIds.length) continue;
    const appliesToArea = (node: MutableNode) => Object.entries<readonly string[]>({ ...effect.area }).every(([field, values]) =>
      values.some((value: string) => value === node[field as keyof PolicyEffectSelector]));
    for (const node of resolvedNodes) {
      const inPolicyArea = !portAdapterEffect ||
        evaluatePortAdapterEffect(effect, {
          reference: { profile: architecture.profile, version: 2, nodes: resolvedNodes },
          node,
        }).permission !== "out-of-scope";
      if (node.owner === effect.owner && appliesToArea(node) && inPolicyArea) {
        node.rules = [...new Set([...node.rules, ...ruleIds])];
      }
    }
  }
  // The feature overview summarizes its resolved descendants. Do this after
  // inheritance so a sibling layer never receives another layer's controls.
  const featureNode = nodes.get(feature)!;
  featureNode.rules = [...new Set(resolvedNodes.filter((node) => node.path === feature ||
    node.path.startsWith(`${feature}/`)).flatMap((node) => node.rules))];
  return { profile: architecture.profile, version: 2, architecture, nodes: resolvedNodes, decisionRecord, extensionRecord, presetRecord, ...effects };
}
