import type { RepositoryModelConfig, RepositoryModelReference, ServerArchitectureConfig } from "@repoatlas/analyzer/architecture";

export type RuntimeKind = "fastify" | "schedule" | "workers";
export type RuntimeTarget = { kind: RuntimeKind; trigger: HTMLButtonElement };
export interface ServerRuntimeProps {
  application: RepositoryModelReference["applications"][number];
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => string | null;
}

export type RuntimeUpdate<Value> = (update: (current: Value) => Value) => string | null;
export interface RuntimeSettings<Value> {
  application: ServerRuntimeProps["application"];
  architecture: ServerArchitectureConfig;
  value: Value;
  onUpdate: RuntimeUpdate<Value>;
}
