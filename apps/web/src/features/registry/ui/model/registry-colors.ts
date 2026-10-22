import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";
import type { RegistryColor } from "@web/features/registry/ui/model/registry-colors.types.js";

export const CATEGORY_COLORS: Record<string, RegistryColor> = {
  architecture: "orange",
  project: "blue",
  quality: "yellow",
  "relative-imports": "violet",
  react: "red",
  zustand: "indigo",
  xstate: "iris",
  types: "green",
  typescript: "cyan",
  tests: "crimson",
  vitest: "amber",
};

const RULE_COLORS: Record<string, RegistryColor> = { DEAD: "pink", DEPS: "blue", TYPECHECK: "indigo" };

export function ruleColor(row: RegistryRow): RegistryColor {
  return RULE_COLORS[row.prefix] ?? CATEGORY_COLORS[row.directory] ?? "gray";
}
