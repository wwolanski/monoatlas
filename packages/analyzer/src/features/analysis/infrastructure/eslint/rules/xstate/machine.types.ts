import type { TSESTree } from "@typescript-eslint/utils";

export interface State {
  source: TSESTree.ObjectExpression;
  parent: State | null;
  name: string;
  id: string | null;
  path: string[];
  children: Map<string, State | null>;
  knownStates: boolean;
  type: string | null;
}

export interface Machine {
  root: State | null;
  nodes: State[];
  ids: Map<string, State[]>;
  readonly unknownIds: boolean;
}
