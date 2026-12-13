export type ConsumerRole = "module-test" | "external-test" | "production";

export type ExportConsumers = Record<ConsumerRole, Set<string>>;
