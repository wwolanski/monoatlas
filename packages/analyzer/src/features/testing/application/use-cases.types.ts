import type { TestingSystemModel, TestingSuiteDeclaration, TestingVariant } from "#src/features/architecture/index.js";
import type { RuntimeFingerprint } from "#src/features/testing/domain/test-evidence.types.js";

export type Snapshot = RuntimeFingerprint & { value: string; execution?: unknown };

type ScenarioFacts = { requirementRefs?: readonly string[] };

export type InventoryFile = {
  path: string;
  role: string;
  owner?: string | null;
  executable?: boolean;
  sha256?: string;
  scenario?: { facts?: ScenarioFacts | null } | null;
  scenarioFacts?: ScenarioFacts | null;
};

export interface TestInvocation {
  root: string;
  system: TestingSystemModel;
  suite: TestingSuiteDeclaration;
  variant: TestingVariant & {shard: string};
  signal?: AbortSignal;
  expectedFingerprint: Snapshot;
  inventory?: readonly InventoryFile[];
}
