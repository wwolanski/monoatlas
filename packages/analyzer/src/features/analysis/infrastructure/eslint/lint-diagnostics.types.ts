import type { validateRuleConfiguration } from "#src/features/rules/validation.js";

import type { Linter } from "eslint";

export type Position = { line?: number; column?: number; endLine?: number; endColumn?: number };

type LintMessage = Pick<Linter.LintMessage, "message" | "severity" | "ruleId" | "fatal" | "messageId" | "fix" | "suggestions"> &
  Position & { engine?: string; oxlintRule?: string; nodeType?: string | null };

export type FileResult = { filePath: string; messages: LintMessage[]; suppressedMessages?: LintMessage[] };

export type Registry = Parameters<typeof validateRuleConfiguration>[0];
