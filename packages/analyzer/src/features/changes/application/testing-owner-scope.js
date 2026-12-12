/** Keep explicit testing ownership complete when a change adds a repository owner. */
export function addTestingOwnerScope(config, { owner, sourceRoots = ["src"], testRoot = "tests", generatedSystem = null }) {
  if (!config.testingSystem) return;

  const system = config.testingSystem;
  system.owners ??= [];
  if (!system.owners.some((entry) => entry.owner === owner)) {
    system.owners.push({ owner, sourceRoots: [...sourceRoots], testRoot, management: "unmanaged",
      reason: "The owner was added by a repository change without an established primary test suite; declare its suite before treating testing as managed." });
  }

  if (generatedSystem) {
    const generatedOwner = generatedSystem.owners.find((entry) => entry.owner === owner);
    if (generatedOwner) system.owners[system.owners.findIndex((entry) => entry.owner === owner)] = structuredClone(generatedOwner);
    system.suites ??= [];
    const generatedSuites = generatedSystem.suites.filter((entry) => entry.owner === owner);
    for (const suite of generatedSuites) {
      const index = system.suites.findIndex((entry) => entry.id === suite.id);
      if (index < 0) system.suites.push(structuredClone(suite));
      else system.suites[index] = structuredClone(suite);
    }
    system.gates ??= [];
    for (const generatedGate of generatedSystem.gates) {
      const gate = structuredClone(generatedGate);
      gate.id = `${gate.id}-${owner.split(":")[1]}`;
      const index = system.gates.findIndex((entry) => entry.id === gate.id);
      if (index < 0) system.gates.push(gate);
      else system.gates[index] = gate;
    }
  } else {
    // Existing full gates now include this owner. The unmanaged declaration and
    // plan task make the missing owner suite explicit until it is configured.
    for (const gate of system.gates ?? []) if (!gate.scopeOwners.includes(owner)) gate.scopeOwners.push(owner);
  }
}
