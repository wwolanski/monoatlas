import type { runTestingSystemVitestQuality } from "#src/features/analysis/vitest.js";
import type { loadConfig } from "#src/features/configuration/node.js";
import type { collectTestingInventory } from "#src/features/repository/typescript.js";
import type { discoverWorkspaceInventory, observeWorkspaceImports } from "#src/features/repository/workspace.js";
import { checkTestingSystem } from "#src/features/testing/infrastructure/repository/testing-system.js";

interface AnalysisInput {
  root: string;
  config: ReturnType<typeof loadConfig>;
  inventory: Awaited<ReturnType<typeof discoverWorkspaceInventory>>;
  graph: Awaited<ReturnType<typeof observeWorkspaceImports>>;
  cacheDirectory?: string | null;
  standalone?: boolean;
  signal?: AbortSignal;
  measure?: <T>(phase: string, operation: () => T | Promise<T>) => Promise<T>;
}

type StaticCheck = ReturnType<typeof checkTestingSystem>;
type VitestCheck = Awaited<ReturnType<typeof runTestingSystemVitestQuality>>;
type WorkspaceCheck = Omit<StaticCheck, "records" | "diagnostics" | "capabilities" | "limitations"> & {
  limitations?: (NonNullable<StaticCheck["limitations"]>[number] | string)[];
  records: (StaticCheck["records"][number] | VitestCheck["records"][number])[];
  diagnostics: StaticCheck["diagnostics"];
  capabilities: StaticCheck["capabilities"] & {vitestQuality?: VitestCheck["capability"]};
};

/** Assemble the repository test convention checker without starting a runner. */
export async function runWorkspaceTestingAnalysis({ root, config, inventory, graph, cacheDirectory, standalone = false, signal, measure = async (_phase, operation) => operation() }: AnalysisInput): Promise<WorkspaceCheck> {
  const checked = await measure("native-quality", () => checkTestingSystem({ root, config, inventory, graph, cacheDirectory }));
  const checkedInventory = checked.inventory;
  if (!checkedInventory) return checked;
  const vitest = await measure("vitest-eslint", async () => {
    const { runTestingSystemVitestQuality } = await import("#src/features/analysis/vitest.js");
    return runTestingSystemVitestQuality({ root, config, inventory: checkedInventory, standalone, signal });
  });
  return { ...checked, diagnostics: [...checked.diagnostics, ...vitest.diagnostics], records: [...checked.records, ...vitest.records],
    limitations: [...(checked.limitations ?? []), ...vitest.limitations],
    capabilities: { ...checked.capabilities, vitestQuality: vitest.capability } };
}

/** Facts consumed by the workspace provider. The full inventory stays local. */
interface TestingProviderResult {
  diagnostics: VitestCheck["diagnostics"];
  records: (VitestCheck["records"][number] | {
    ruleId: string; owner: string | null | undefined; status: string;
    executor: { provider: string; integration: string; rule: string };
    scope: { kind: string; paths: string[]; coverage: string; description: string };
  })[];
  capabilities: object;
  unknown: { ruleIds: string[]; path: string | null; reason: string }[];
  limitations?: (string | { capability: string; path: string; reason: string; unknown?: boolean })[];
  syntaxCache?: ReturnType<typeof collectTestingInventory>["syntaxCache"];
  selection?: ReturnType<typeof collectTestingInventory>["selection"];
}

export async function runWorkspaceTestingProvider(context: AnalysisInput): Promise<TestingProviderResult> {
  const { inventory, ...output } = await runWorkspaceTestingAnalysis(context);
  return { ...output, syntaxCache: inventory?.syntaxCache, selection: inventory?.selection };
}
