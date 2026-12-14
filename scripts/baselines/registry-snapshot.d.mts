type Counts = { total: number; rule: number; "project-validation": number };
type RegistrySnapshot = {
  apiVersion: string;
  counts: Counts;
  acceptanceCorpora: { id: string; path: string; description: string; ruleIds: string[] }[];
  entries: { category: string; name: string; contract: { kind: string; code: string } }[];
};

export function buildRegistrySnapshot(options: {
  apiVersion: string;
  expectedCounts: Counts;
  additionalAcceptanceCorpora?: readonly (readonly string[])[];
}): RegistrySnapshot;
export function serializeRegistrySnapshot(value: RegistrySnapshot): string;
export function checkRegistrySnapshot(options?: { write?: boolean }): void;
