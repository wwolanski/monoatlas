export type RuleSeverity = "error" | "warning" | "info";
export interface RegistryRow {
  id: string;
  code: string;
  kind: "rule" | "project-validation";
  family: string;
  subject: string;
  name: string;
  displayName: string;
  prefix: string;
  category: string;
  registryCategory: string;
  directory: string;
  directoryLabel: string;
  directoryOrder: number;
  summary: string;
  message: string;
  capability: string;
  certainty:
    | "deterministic"
    | "static-approximation"
    | "heuristic"
    | "runtime-measurement"
    | "external-state"
    | "semantic-review";
  tags: readonly string[];
  packageRule: boolean;
  metadataText: string;
  reason: string;
  details: readonly string[];
  fix: string;
  executors: readonly RegistryExecutor[];
  executorText: string;
  files: readonly string[];
  fileText: string;
  rules: readonly string[];
  ruleText: string;
  configuration: RegistryConfiguration;
}

interface RegistryExecutor {
  provider: string;
  integration: string;
  rule: string;
  file?: string;
}

interface RegistryOptionSchema {
  description?: string;
  type?: string | readonly string[];
  enum?: readonly unknown[];
  default?: unknown;
  "x-defaultFrom"?: string;
}

interface RegistryConfigurationInput {
  path: string;
  role: string;
  description: string;
}

interface RegistryConfigurationExample {
  description: string;
  config: Record<string, unknown>;
}

interface RegistryArchitectureMapping {
  status: "unmapped" | "declared";
  effects: readonly string[];
  reason: string;
}

interface RegistryConfiguration {
  path: string;
  architecture: RegistryArchitectureMapping;
  defaults: {
    enabled: true;
    severity: "error" | "warning" | "info";
    exceptions: readonly string[];
  };
  options: Record<string, RegistryOptionSchema>;
  inputs: readonly RegistryConfigurationInput[];
  examples: readonly RegistryConfigurationExample[];
}
