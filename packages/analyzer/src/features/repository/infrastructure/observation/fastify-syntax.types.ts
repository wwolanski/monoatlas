import type { Environment } from "#src/features/repository/infrastructure/observation/fastify-syntax.js";

import type ts from "typescript";

export interface Imported { specifier: string; name: string; typeOnly: boolean; namespace?: boolean }
export type Value = { known: boolean; value?: unknown; unknownFields?: string[] };
export type Property = { found: true; known: true; node: ts.Node; state: State } |
  { found: false; known: boolean; node?: never; state?: never } |
  { found: true; known: false; node?: never; state?: never };
export type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;
export interface Plugin {
  file: string; node: FunctionNode; name: string; registrationTarget?: string | null;
  unresolvedExport?: false; state?: State; isFastifyPlugin?: boolean;
}
export interface Instance {
  kind: "instance"; scope: string; schemas: Map<string, unknown>;
  fastifyRootId?: string; exposeHeadRoutes?: boolean | null;
}
type Unresolved = { kind: "unresolved-instance"; file: string; reason?: string; name?: string };
export type Binding = Instance | Unresolved | (Plugin & { kind: "plugin" }) |
  { kind: "fastify-type"; name: string } |
  { kind: "unknown" | "fastify-factory" | "fastify-namespace" | "fastify-dynamic-factory" | "fastify-dynamic-namespace"; file?: string } |
  { kind: "value"; node: ts.Node; env: Environment; file: string } |
  { kind: "static-value"; value: unknown } |
  { kind: "method"; method: string; instance: Instance | Unresolved } |
  { kind: "declaration"; node: ts.Node; file: string; env?: Environment } |
  { kind: "import-function"; specifier: string; file: string | null; name: string } |
  (Imported & { kind: "import"; file: string });
export interface Context {
  scope: string; prefix: string; prefixKnown: boolean; registrationId: string; staticIteration?: string;
  schemas: Map<string, unknown>; roots: Set<Instance>; isEntry: boolean; reachable: boolean;
  conditional?: boolean; bootstrapFactory?: FunctionNode | null;
}
export interface State {
  file: string; env: Environment; scope: string; context: Context;
  functionNode?: FunctionNode; factoryReturnSeen?: Set<string>;
}
