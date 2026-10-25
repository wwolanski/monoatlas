import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

const PARAMETER_LABELS: Record<string, string> = {
  mode: "Write access", engine: "State engine", binding: "UI state binding", state: "State contract",
  owner: "Owner", placement: "Selector placement", hooks: "Hook placement", module: "Module",
  role: "Architecture role", uiRole: "UI responsibility", stateRole: "State responsibility",
};

export function readableValue(parameter: string, value: string | null, decisionId?: string): string {
  if (value === null) return "Not resolved";
  if (decisionId) {
    const option = catalog.decisions[decisionId]?.options[value];
    if (option) return option.label;
  }
  if (parameter === "engine") return catalog.stateEngines[value]?.label ?? value;
  if (parameter === "owner" || parameter === "module") return catalog.modules[value]?.label ?? value;
  if (parameter === "state") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") return JSON.stringify(parsed, null, 2);
    } catch {
      // Most state contracts are short identifiers, which are clearer as written.
    }
  }
  return value;
}

export function parameterLabel(parameter: string, decisionId?: string): string {
  return (decisionId && catalog.decisions[decisionId]?.label) ?? PARAMETER_LABELS[parameter] ??
    parameter.replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
