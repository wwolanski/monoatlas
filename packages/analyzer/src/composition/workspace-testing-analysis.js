import { checkTestingSystem } from "#src/infrastructure/repository/checks/testing-system.js";
import { runTestingSystemVitestQuality } from "#src/infrastructure/eslint/testing-system-vitest.js";

/** Assemble the repository test convention checker without starting a runner. */
export async function runWorkspaceTestingAnalysis({ root, config, inventory, graph, standalone = false }) {
  const checked = checkTestingSystem({ root, config, inventory, graph });
  if (!checked.inventory) return checked;
  const vitest = await runTestingSystemVitestQuality({ root, config, inventory: checked.inventory, standalone });
  return { ...checked, diagnostics: [...checked.diagnostics, ...vitest.diagnostics], records: [...checked.records, ...vitest.records],
    limitations: [...checked.limitations, ...vitest.limitations],
    capabilities: { ...checked.capabilities, vitestQuality: vitest.capability } };
}
