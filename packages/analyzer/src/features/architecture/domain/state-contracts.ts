import type {
  ArchitectureDecisionCatalog, ArchitectureDecisionRecord, ArchitectureStatePolicy,
  DecisionArchitectureReferenceNode,
} from "#src/features/architecture/domain/model.types.js";

type StateNode = { -readonly [K in keyof DecisionArchitectureReferenceNode]: DecisionArchitectureReferenceNode[K] };

/** Resolve catalog-owned state responsibilities without changing layer roles. */
export function applyStateContracts(catalog: ArchitectureDecisionCatalog, nodes: StateNode[], decisions: readonly ArchitectureDecisionRecord[]): void {
  const values = new Map(decisions.filter((entry) => entry.active).map((entry) => [entry.id, entry.value]));
  for (const node of nodes) {
    if (!node.stateRole) continue;
    const definition = catalog.modules[node.module!]?.state;
    if (!definition) throw new TypeError(`State node ${node.nodeId} has no owning state contract`);
    node.statePolicy = {
      version: 1, module: node.module!, responsibility: node.stateRole,
      engine: values.get(definition.engineDecision)!,
      ...(definition.bindingDecision ? { binding: values.get(definition.bindingDecision) } : {}),
      ...(definition.accessDecision ? { writes: values.get(definition.accessDecision) } : {}),
      ...(definition.selectorDecision ? { selectors: values.get(definition.selectorDecision) } : {}),
      ...(definition.subscriptionDecision && values.get(definition.engineDecision)! === "zustand"
        ? { subscriptions: values.get(definition.subscriptionDecision) } : {}),
      status: catalog.stateEngines[values.get(definition.engineDecision)!].status,
    } as ArchitectureStatePolicy;
    const checksByRole = {
      store: ["STATE-001", "STATE-003", "BOUNDARY-027"],
      action: ["STATE-001", "STATE-003", "BOUNDARY-027", "BOUNDARY-032"],
      workflow: ["STATE-001", "STATE-003", "BOUNDARY-032"],
      binding: ["STATE-002", "STATE-004", "STATE-006"],
      runtime: ["STATE-001", "STATE-005", "BOUNDARY-028", "BOUNDARY-029", "BOUNDARY-030"],
      selector: node.statePolicy.selectors === "directory"
        ? ["BOUNDARY-031", "PURITY-001", "PURITY-002"] : [],
    };
    const checks = [...(checksByRole[node.stateRole] ?? []),
      ...(node.statePolicy.module === "global-state" && node.stateRole === "store" ? ["BOUNDARY-026"] : []),
      ...(node.stateRole === "runtime" && node.statePolicy.engine === "zustand" ? ["STATE-013"] : []),
      ...(node.stateRole === "binding" && node.statePolicy.engine === "zustand" && node.statePolicy.selectors === "directory" ? ["STATE-010"] : []),
    ];
    node.rules = [...new Set([...node.rules, ...checks])];
  }
  // Consumer requirements also inspect files outside the state directory. The
  // adapter resolves the actual imported target before using any owner's policy.
  const states = nodes.filter((node) => node.statePolicy);
  for (const node of nodes) {
    const relevant = states.filter((target) => target.stateRole === "store");
    if (!relevant.length) continue;
    const checks = ["STATE-006", "BOUNDARY-032", "STATE-007", "STATE-008"];
    if (relevant.some((target) => target.statePolicy!.writes === "actions")) checks.push("STATE-009");
    if (relevant.some((target) => target.statePolicy!.engine === "zustand" && target.statePolicy!.selectors === "directory")) checks.push("STATE-010");
    if (relevant.some((target) => target.statePolicy!.engine === "zustand" && target.statePolicy!.binding === "direct" && target.statePolicy!.selectors === "directory")) checks.push("STATE-022");
    node.rules = [...new Set([...node.rules, ...checks])];
  }
}

export function validateStateContracts(catalog: ArchitectureDecisionCatalog, fail: (field: string, message: string) => never): void {
  const responsibilities = ["store", "selector", "action", "binding", "runtime", "workflow"];
  for (const [id, module] of Object.entries(catalog.modules)) {
    if (!module.state) continue;
    for (const [key, decisionId] of Object.entries(module.state)) {
      if (!["engineDecision", "bindingDecision", "accessDecision", "selectorDecision", "subscriptionDecision"].includes(key)) fail(`modules.${id}.state`, `unknown field ${key}`);
      const decision = catalog.decisions[decisionId];
      if (!decision || decision.module !== id) fail(`modules.${id}.state`, `decision ${decisionId} must belong to this module`);
      const allowed = key === "engineDecision" ? Object.keys(catalog.stateEngines)
        : key === "bindingDecision" ? ["direct", "hooks"] : key === "selectorDecision" ? ["colocated", "directory"] : key === "subscriptionDecision" ? ["selected", "atomic"] : ["actions", "direct"];
      if (Object.keys(decision.options).some((value) => !allowed.includes(value))) fail(`modules.${id}.state`, `unsupported options in ${decisionId}`);
    }
    if (!module.state.engineDecision) fail(`modules.${id}.state`, "must declare an engine decision");
  }
  const contributions = [...Object.values(catalog.extensions), ...Object.values(catalog.decisions)
    .flatMap((decision) => Object.values(decision.options).map((option) => ({ ...option, module: decision.module })))];
  for (const contribution of contributions) for (const node of contribution.nodes ?? []) {
    if (node.stateRole === undefined) continue;
    const module = node.module ?? contribution.module;
    if (!responsibilities.includes(node.stateRole) || !catalog.modules[module]?.state) fail(`nodes.${node.nodeId}`, "stateRole requires a supported responsibility and a state owner");
    if (["binding", "runtime"].includes(node.stateRole) && node.role !== "ui") fail(`nodes.${node.nodeId}`, "state bindings and React runtime belong to UI");
  }
  for (const [id, engine] of Object.entries(catalog.stateEngines)) {
    if (!["contract-only", "runtime"].includes(engine.status) || !Array.isArray(engine.rawWrites) || engine.rawWrites.some((name) => typeof name !== "string")) fail(`stateEngines.${id}`, "requires integration status and rawWrites");
  }
  for (const api of catalog.stateApis) {
    if (!catalog.stateEngines[api.engine] || typeof api.package !== "string" || !["definition", "binding", "lifecycle", "remote"].includes(api.kind) ||
      (api.names !== undefined && (!Array.isArray(api.names) || api.names.some((name) => typeof name !== "string")))) fail("stateApis", "invalid package API classification");
  }
}
