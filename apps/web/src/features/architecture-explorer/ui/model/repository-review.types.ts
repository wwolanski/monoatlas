import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

export type JsonRecord = Record<string, unknown>;
export type Filters = { owner: string; runtime: boolean; typeOnly: boolean; query: string; provenance: string };
export interface RepositoryReviewProps { config: RepositoryModelConfig; baseline: RepositoryModelConfig }
