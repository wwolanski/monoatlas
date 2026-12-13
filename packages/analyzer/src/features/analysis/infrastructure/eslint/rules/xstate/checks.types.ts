import type { Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

export type Report = (node: Node, messageId: string, data?: Record<string, string>) => void;
