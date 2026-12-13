import type {
  PolicyEffectEvaluation, PolicyEffectInstance, PolicyModelBoundary, PolicyEffectProjectionSupport,
} from "#src/features/architecture/domain/model.types.js";
const condition = {
  id: "resolved-style-evidence",
  description: "The style checker must resolve stylesheet ownership and recognized CSS or import facts.",
};
const placementCondition = {
  id: "resolved-stylesheet-owner",
  description: "Resolve whether this stylesheet belongs to global styles or a local UI component before assessing its location.",
};
const importerCondition = {
  id: "resolved-style-imports",
  description: "Resolve whether this source imports a local or global stylesheet before assessing its dependency direction.",
};

const result = (permission: PolicyEffectEvaluation["permission"], reason: string, conditions: PolicyEffectEvaluation["conditions"] = []): PolicyEffectEvaluation => ({
  permission, presence: "out-of-scope", conditions, reason,
});

const isStylesheet = (path?: string) => typeof path === "string" && /\.css$/i.test(path);
const isStyleImporter = (path?: string) => typeof path === "string" && /\.(?:css|html|[cm]?[jt]sx?)$/i.test(path);
const isUiComponent = (node?: PolicyModelBoundary | null) => node?.role === "ui" && node.uiRole === "components";
const isGlobalStyleNode = (node?: PolicyModelBoundary | null) => node?.owner === "repository" && node.module === "global-styles";

/** Project style ownership metadata without claiming CSS syntax was inspected. */
export function evaluateStylePolicyProjection(
  effect: Pick<PolicyEffectInstance, "applicability" | "definitionId">,
  { node, path }: { node?: PolicyModelBoundary | null; path?: string } = {},
): PolicyEffectEvaluation {
  if (effect.applicability === "out-of-scope") return result("out-of-scope", "This style requirement is inactive for the current repository configuration.");
  if (effect.applicability === "unknown") return result("unknown", "The style requirement's repository activation is unresolved.", [condition]);

  const id = effect.definitionId;
  if (id === "style-placement") {
    if (isStylesheet(path) || isUiComponent(node) || isGlobalStyleNode(node)) {
      return result("conditional", "Stylesheet placement is assessed against the resolved global or component owner.", [placementCondition]);
    }
    return result("out-of-scope", "Style placement applies to stylesheet paths and component-owned style areas.");
  }
  if (["style-local-module", "style-local-scope"].includes(id)) {
    return isUiComponent(node)
      ? result("conditional", "Local component styles are assessed within this resolved UI component area.", [condition])
      : result("out-of-scope", "Local module and selector-scope requirements apply only to component-owned UI areas.");
  }
  if (id === "style-owner-import") {
    return isStyleImporter(path) || isUiComponent(node)
      ? result("conditional", "Local stylesheet dependencies are assessed against their resolved component owner.", [importerCondition])
      : result("out-of-scope", "Style-owner import direction applies to source and stylesheet importers.");
  }
  if (id === "style-global-import") {
    return isStyleImporter(path) || isGlobalStyleNode(node)
      ? result("conditional", "Global stylesheet dependencies are assessed against the declared entry and import chain.", [importerCondition])
      : result("out-of-scope", "Global style import direction applies to source and stylesheet importers.");
  }
  if (id === "style-bootstrap-global") {
    return node?.role === "entrypoint"
      ? result("conditional", "The configured application bootstrap must load the global style entry.", [condition])
      : result("out-of-scope", "Global style bootstrap applies only to an application entrypoint.");
  }
  return result("out-of-scope", "This place is outside the style effect's resolved target role.");
}

export function getStylePolicyProjection(): PolicyEffectProjectionSupport {
  return {
    support: "spatial",
    reason: "Resolved style roles and affected modules are projected as conditional metadata; CSS facts and checker execution remain separate.",
  };
}

export const isStylePolicyEffect = (effect: Pick<PolicyEffectInstance, "checks">): boolean => effect?.checks?.some(({ rule }) => /^STYLE-\d{3}$/.test(rule)) ?? false;
export const isStylePolicyEffectId = (id: unknown): boolean => typeof id === "string" && id.startsWith("style-");
