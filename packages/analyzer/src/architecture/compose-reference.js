import skeleton from "#src/architecture/decision-skeleton.json" with { type: "json" };
import { architectureDecisionCatalog, resolveArchitectureSelections } from "#src/architecture/decisions.js";
import { extensionRequirements } from "#src/architecture/validate-catalog.js";
import { resolveArchitectureEffects } from "#src/architecture/resolve-effects.js";

export function composeReferenceArchitecture({ architecture, source, features, packages, tests, featureName }) {
  const feature = `${features}/${featureName}`;
  const anchors = { source, features, packages, tests, feature, featureName,
    ...Object.fromEntries(Object.entries(architecture.layers).map(([role, name]) => [role, `${feature}/${name}`])) };
  const { decisionRecord, extensionRecord, presetRecord } = resolveArchitectureSelections(architecture, featureName);
  const enabled = Object.fromEntries(extensionRecord.map((entry) => [entry.id, entry.enabled]));
  const nodes = new Map();
  function contribute(definition, provenance) {
    if (extensionRequirements(definition).some((id) => !enabled[id])) return;
    let omitted = false;
    const path = definition.path.replace(/\{([^}]+)\}/g, (_, anchor) => {
      if (!Object.hasOwn(anchors, anchor)) throw new TypeError(`Unknown structural anchor "${anchor}"`);
      if (anchors[anchor] === null) omitted = true;
      return anchors[anchor] ?? "";
    });
    if (omitted) return;
    if (nodes.has(path)) throw new TypeError(`Architecture contributions collide at "${path}"`);
    const fields = { ...definition };
    delete fields.requires;
    if (typeof fields.nodeId !== "string" || !["repository", "feature"].includes(fields.owner) || !["structural", "base", "example"].includes(fields.contentKind)) {
      throw new TypeError(`Architecture contribution "${path}" must declare nodeId, owner, and contentKind`);
    }
    fields.owner = fields.owner === "feature" ? featureName : "repository";
    const kind = fields.kind ?? "directory";
    const presence = fields.presence ?? "optional";
    const open = kind === "directory" && (fields.open ?? true);
    nodes.set(path, { ...fields, path, kind, presence, open, allowFiles: kind === "directory" && (fields.allowFiles ?? open),
      ...(kind === "file" ? { requirement: fields.requirement ?? "exact" } : {}),
      ...(fields.module || provenance.module ? { module: fields.module ?? provenance.module } : {}),
      required: presence === "required", coverage: fields.coverage ?? "enforced",
      rules: [...new Set(["STRUCTURE-002", ...(fields.rules ?? [])])], provenance: [provenance] });
  }
  const blueprintOrigin = { kind: "blueprint", id: architecture.blueprint, scope: "repository", owner: "repository", source: "blueprint" };
  for (const node of skeleton) contribute(node, blueprintOrigin);
  function requireLayers(definition, provenance) {
    for (const role of definition.requiresLayers ?? []) {
      const node = nodes.get(anchors[role]);
      node.required = true;
      node.presence = "required";
      node.provenance.push(provenance);
    }
  }
  for (const entry of extensionRecord) {
    if (!entry.enabled) continue;
    const definition = architectureDecisionCatalog.extensions[entry.id];
    const provenance = { kind: "extension", ...entry };
    requireLayers(definition, provenance);
    for (const node of definition.nodes) contribute(node, provenance);
  }
  for (const entry of decisionRecord) {
    if (!entry.active) continue;
    const definition = architectureDecisionCatalog.decisions[entry.id];
    const provenance = { kind: "decision", ...entry };
    requireLayers(definition.options[entry.value], provenance);
    for (const node of definition.options[entry.value].nodes) contribute(node, provenance);
  }
  for (const [setId, definition] of Object.entries(architectureDecisionCatalog.examples ?? {})) {
    for (const node of definition.nodes) contribute(node, { kind: "example", id: setId, scope: "feature", owner: featureName, source: "catalog" });
  }
  for (const node of nodes.values()) {
    const parent = node.path.slice(0, node.path.lastIndexOf("/"));
    if (node.path !== source && node.path !== packages && node.path !== tests && !nodes.has(parent)) {
      throw new TypeError(`Architecture contribution "${node.path}" has no declared parent`);
    }
  }
  const resolvedNodes = [...nodes.values()];
  const effects = resolveArchitectureEffects({ architecture, featureName, decisionRecord, extensionRecord, nodes: resolvedNodes });
  return { profile: architecture.profile, version: 2, architecture, nodes: resolvedNodes, decisionRecord, extensionRecord, presetRecord, ...effects };
}
