import type { ArchitecturePolicyProjection } from "@repoatlas/analyzer/architecture";

export type PolicyTarget = ArchitecturePolicyProjection["nodes"][number];
export type ProjectionStatus = PolicyTarget["subjects"][number]["permission"] | "partial" | "unavailable";
