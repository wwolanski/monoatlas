import { lintIntegrations } from "#src/features/architecture/contracts.js";

export const shippedEslintIntegrations: typeof lintIntegrations = lintIntegrations;

const available = new Set(shippedEslintIntegrations.flatMap(({ provider, integration, rules }) =>
  rules.map((rule) => `${provider}:${integration}:${rule}`)));

/** Availability is shipping evidence, never proof of execution or path coverage. */
export function builtinEslintExecutorAvailability(executor: { provider: string; integration: string; rule: string }): "unknown" | "available" {
  return available.has(`${executor.provider}:${executor.integration}:${executor.rule}`) ? "available" : "unknown";
}
