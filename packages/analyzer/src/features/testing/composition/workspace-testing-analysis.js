import { checkTestingSystem } from "#src/features/testing/infrastructure/adapters/out/repository/testing-system.js";

/** Assemble the repository test convention checker without starting a runner. */
export async function runWorkspaceTestingAnalysis({ root, config, inventory, graph, cacheDirectory, standalone = false, signal, measure = async (_phase, operation) => operation() }) {
  const checked = await measure("native-quality", () => checkTestingSystem({ root, config, inventory, graph, cacheDirectory }));
  if (!checked.inventory) return checked;
  const vitest = await measure("vitest-eslint", async () => {
    const { runTestingSystemVitestQuality } = await import("#src/features/analysis/vitest.js");
    return runTestingSystemVitestQuality({ root, config, inventory: checked.inventory, standalone, signal });
  });
  return { ...checked, diagnostics: [...checked.diagnostics, ...vitest.diagnostics], records: [...checked.records, ...vitest.records],
    limitations: [...checked.limitations, ...vitest.limitations],
    capabilities: { ...checked.capabilities, vitestQuality: vitest.capability } };
}

/** Run static testing convention analysis for one workspace task.
 * @param {{
 *   root: string;
 *   config: object;
 *   inventory: { nodes: readonly object[], files: readonly { path: string, workspaceId: string }[] };
 *   graph: { nodes: readonly object[], edges: readonly object[] };
 *   cacheDirectory?: string | null;
 *   signal?: AbortSignal;
 *   standalone?: boolean;
 * }} context
 * @returns {Promise<unknown>}
 */
export async function runWorkspaceTestingProvider(context) {
  const { inventory, ...output } = await runWorkspaceTestingAnalysis(context);
  return { ...output, syntaxCache: inventory?.syntaxCache };
}
