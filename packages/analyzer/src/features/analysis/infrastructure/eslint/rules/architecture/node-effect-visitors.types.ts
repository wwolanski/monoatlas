import type { Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

export type IoFact = { api: string; kind: "network" | "storage" | "environment"; source?: "node" };

export type IoReport = (node: Node, fact: IoFact) => void;

export type Uncertain = (node: Node, reason: string) => void;
