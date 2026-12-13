export type ConsumerRole = "module-test" | "external-test" | "production";
export type ExportConsumers = Record<ConsumerRole, Set<string>>;

/** Absence is useful only for an internal interface whose consumers are observable. */
export function testOnlyConsumers(usage: ExportConsumers | undefined): string[] | null {
  if (!usage || !usage["module-test"].size || usage.production.size || usage["external-test"].size) return null;
  return [...usage["module-test"]].sort();
}
