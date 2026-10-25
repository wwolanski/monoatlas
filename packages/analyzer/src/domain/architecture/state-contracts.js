/** Resolve catalog-owned state responsibilities without changing layer roles. */
export function applyStateContracts(catalog, nodes, decisions) {
  const values = new Map(decisions.filter((entry) => entry.active).map((entry) => [entry.id, entry.value]));
  for (const node of nodes) {
    if (!node.stateRole) continue;
    const definition = catalog.modules[node.module]?.state;
    if (!definition) throw new TypeError(`State node ${node.nodeId} has no owning state contract`);
    node.statePolicy = {
      version: 1, module: node.module, responsibility: node.stateRole,
      engine: values.get(definition.engineDecision),
      ...(definition.bindingDecision ? { binding: values.get(definition.bindingDecision) } : {}),
      ...(definition.accessDecision ? { writes: values.get(definition.accessDecision) } : {}),
      ...(definition.subscriptionDecision && values.get(definition.engineDecision) === "zustand"
        ? { subscriptions: values.get(definition.subscriptionDecision) } : {}),
      status: catalog.stateEngines[values.get(definition.engineDecision)].status,
    };
    const checks = node.stateRole === "selector" ? ["BOUNDARY-031", "PURITY-001", "PURITY-002"] : ["ARCH-028"];
    node.rules = [...new Set([...node.rules, ...checks])];
  }
  // Access restrictions also inspect consumers outside the state directory.
  if (nodes.some((node) => node.statePolicy)) {
    for (const node of nodes) {
      node.rules = [...new Set([...node.rules, "ARCH-030"])];
    }
  }
}

export function validateStateContracts(catalog, fail) {
  const responsibilities = ["store", "selector", "action", "binding", "runtime", "workflow"];
  for (const [id, module] of Object.entries(catalog.modules)) {
    if (!module.state) continue;
    for (const [key, decisionId] of Object.entries(module.state)) {
      if (!["engineDecision", "bindingDecision", "accessDecision", "subscriptionDecision"].includes(key)) fail(`modules.${id}.state`, `unknown field ${key}`);
      const decision = catalog.decisions[decisionId];
      if (!decision || decision.module !== id) fail(`modules.${id}.state`, `decision ${decisionId} must belong to this module`);
      const allowed = key === "engineDecision" ? Object.keys(catalog.stateEngines)
        : key === "bindingDecision" ? ["direct", "hooks"] : key === "subscriptionDecision" ? ["selected", "atomic"] : ["actions", "direct"];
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
