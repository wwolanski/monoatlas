import type { RepositoryModelConfig, RepositoryModelReference, ServerArchitectureConfig, ServerArchitectureOptions } from "@monoatlas/analyzer/architecture";

export type RuntimeKind = "fastify" | "schedule" | "workers";
export type RuntimeTarget = { kind: RuntimeKind; trigger?: HTMLButtonElement };
export interface ServerRuntimeProps {
  application: RepositoryModelReference["applications"][number];
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => string | null;
  config?: RepositoryModelConfig;
  options?: ServerArchitectureOptions;
}

export type RuntimeUpdate<Value> = (update: (current: Value) => Value) => string | null;
export interface RuntimeSettings<Value> {
  application: ServerRuntimeProps["application"];
  architecture: ServerArchitectureConfig;
  config?: RepositoryModelConfig;
  options?: ServerArchitectureOptions;
  value: Value;
  onUpdate: RuntimeUpdate<Value>;
}
