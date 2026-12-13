import type { Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import type { resolveStateFile } from "#src/features/analysis/infrastructure/eslint/state-contract-settings.js";

import type { TSESTree } from "@typescript-eslint/utils";

export type ResolvedState = ReturnType<typeof resolveStateFile>;

export type State = ResolvedState & {
  reference: NonNullable<ResolvedState["reference"]>;
  readonly effectMetadata: NonNullable<ResolvedState["effectMetadata"]>;
};

export type Input = Node | null | undefined;

export type Callable = TSESTree.FunctionDeclaration | TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression;
