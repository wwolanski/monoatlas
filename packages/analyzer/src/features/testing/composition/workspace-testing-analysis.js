import { checkTestingSystem } from "#src/features/testing/infrastructure/adapters/out/repository/testing-system.js";

/** Assemble the repository test convention checker without starting a runner. */
export async function runWorkspaceTestingAnalysis({ root, config, inventory, graph, cacheDirectory, standalone = false, signal, measure = async (_phase, operation) => operation() }) {
  const checked = await measure("native-quality", () => checkTestingSystem({ root, config, inventory, graph, cacheDirectory }));
  if (!checked.inventory) return checked;
  const vitest = await measure("vitest-eslint", async () => {
    const { runTestingSystemVitestQuality } = await import("#src/features/analysis/infrastructure/adapters/out/eslint/testing-system-vitest.js");
    return runTestingSystemVitestQuality({ root, config, inventory: checked.inventory, standalone, signal });
  });
  return { ...checked, diagnostics: [...checked.diagnostics, ...vitest.diagnostics], records: [...checked.records, ...vitest.records],
    limitations: [...checked.limitations, ...vitest.limitations],
    capabilities: { ...checked.capabilities, vitestQuality: vitest.capability } };
}

export async function runWorkspaceTestingProvider(context) {
  const { inventory, ...output } = await runWorkspaceTestingAnalysis(context);
  return { ...output, syntaxCache: inventory?.syntaxCache };
}
