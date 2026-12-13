import { architectureDecisionCatalog as catalog } from "#src/features/architecture/domain/decisions.js";
import type {
  ArchitectureDecisionOption, ArchitectureFlowDefinition, ArchitectureOrigin, DecisionArchitectureReferenceNode,
  ReferenceArchitecture,
} from "#src/features/architecture/domain/model.types.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

type EffectNode = DecisionArchitectureReferenceNode & { policyIds: string[] };

/** Resolve impact, runtime flows and declared check coverage independently of UI. */
export function resolveArchitectureEffects(
  { architecture, featureName, decisionRecord, extensionRecord, nodes }: Pick<ReferenceArchitecture, "architecture" | "decisionRecord" | "extensionRecord"> & { featureName: string; nodes: EffectNode[] },
): Pick<ReferenceArchitecture, "moduleRecord" | "policyBindings" | "flows"> {
  const enabled = Object.fromEntries(extensionRecord.map((entry) => [entry.id, entry.enabled]));
  const policyOrigins = new Map<string, ArchitectureOrigin[]>();
  const flows = new Map<string, { definition: ArchitectureFlowDefinition; origins: ArchitectureOrigin[] }>();
  function add(definition: Pick<ArchitectureDecisionOption, "flows" | "policies">, origin: ArchitectureOrigin) {
    for (const id of definition.policies ?? []) {
      const origins = policyOrigins.get(id) ?? [];
      origins.push(origin);
      policyOrigins.set(id, origins);
    }
    for (const flow of definition.flows ?? []) {
      if (extensionRequirements(flow).some((id) => !enabled[id])) continue;
      if ([flow.from, flow.via, flow.to].some((id) => id && catalog.modules[id].extension && !enabled[catalog.modules[id].extension])) continue;
      const fields = { ...flow };
      delete fields.requires;
      const previous = flows.get(flow.id);
      if (previous && JSON.stringify(previous.definition) !== JSON.stringify(fields)) throw new TypeError(`Architecture flows conflict at "${flow.id}"`);
      flows.set(flow.id, { definition: fields, origins: [...(previous?.origins ?? []), origin] });
    }
  }
  add(catalog.blueprints[architecture.blueprint], { kind: "blueprint", id: architecture.blueprint });
  for (const entry of extensionRecord) if (entry.enabled) add(catalog.extensions[entry.id], { kind: "extension", ...entry });
  for (const entry of decisionRecord) if (entry.active) {
    const definition = catalog.decisions[entry.id];
    const origin: ArchitectureOrigin = { kind: "decision", ...entry };
    add(definition, origin);
    add(definition.options[entry.value], origin);
  }
  const moduleRecord = Object.entries(catalog.modules).map(([id, definition]) => ({
    id, ...definition, enabled: !definition.extension || enabled[definition.extension],
    owner: definition.scope === "repository" ? "repository" : featureName,
    decisions: Object.entries(catalog.decisions).filter(([, decision]) => decision.module === id).map(([key]) => key),
    affectedBy: decisionRecord.filter((entry) => entry.active && entry.module !== id && entry.affectedModules.includes(id)).map((entry) => entry.id),
    requires: definition.extension ? extensionRequirements(catalog.extensions[definition.extension]) : [],
    paths: nodes.filter((node) => node.module === id || node.provenance?.some((origin) => "module" in origin && origin.module === id)).map((node) => node.path),
  }));
  const activeModules = new Set(moduleRecord.filter((entry) => entry.enabled).map((entry) => entry.id));
  const policyBindings = [...policyOrigins].map(([id, origins]) => {
    const definition = catalog.policies[id];
    const modules = definition.modules.filter((module) => activeModules.has(module) &&
      (!catalog.modules[module].state || origins.some((origin) => "module" in origin && origin.module === module)));
    const appliesToNode = (node: EffectNode) => {
      const module = node.module ?? node.role;
      const scope = node.owner === "repository" ? "repository" : "feature";
      return (catalog.modules[module]?.scope === scope && modules.includes(module)) || definition.nodeIds?.includes(node.nodeId);
    };
    return {
      id, ...definition, modules, origins,
      targetOwners: [...new Set(nodes.filter(appliesToNode).map((node) => node.owner))],
    };
  });
  for (const node of nodes) {
    const module = node.module ?? node.role;
    const scope = node.owner === "repository" ? "repository" : "feature";
    const relevant = policyBindings.filter((policy) =>
      (catalog.modules[module]?.scope === scope && policy.modules.includes(module)) || policy.nodeIds?.includes(node.nodeId));
    node.policyIds = relevant.map((policy) => policy.id);
  }
  return { moduleRecord, policyBindings, flows: [...flows.values()].map(({ definition, origins }) => ({ ...definition, origins })) };
}
