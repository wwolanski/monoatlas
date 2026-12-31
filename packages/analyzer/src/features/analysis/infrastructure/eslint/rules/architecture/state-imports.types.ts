import type { Input, State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Listeners, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

export interface Origin {
  name: string;
  file?: string | null;
  package?: string | null;
  transparentReexport?: boolean;
  trail?: (string | null)[];
  contextStore?: boolean;
  contextField?: string;
  contextIdentity?: string;
}

export interface Imports {
  origins(node: Input, seen?: Set<Node>): Origin[];
  confirmedContext(origin: Origin): boolean;
  contextField(origin: Origin): string | null | undefined;
  visitors(check: ImportCheck): Listeners;
  uniqueStateTarget(input: Input): State["node"];
}

export type ImportCheck = (origins: Origin[], node: Node) => void;
