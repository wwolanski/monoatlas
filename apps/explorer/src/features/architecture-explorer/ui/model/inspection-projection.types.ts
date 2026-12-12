import type { ArchitecturePolicyProjection } from "@monoatlas/analyzer/architecture";

export type PolicyTarget = ArchitecturePolicyProjection["nodes"][number];
export type ProjectionStatus = PolicyTarget["subjects"][number]["permission"] | "partial" | "unavailable";
