import { describe, expect, it } from "vitest";

import { architectureDecisionCatalog, createReferenceArchitecture, getArchitectureOptions, getArchitecturePolicyInspection, getPolicyEffectMetadata, resolveArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";

const styleEffects = (reference: ReturnType<typeof createReferenceArchitecture>) => getPolicyEffectMetadata([reference]).effects
  .filter(({ definitionId }) => definitionId.startsWith("style-"));

describe("application UI and style architecture", () => {
  it("exposes global style activation and organization under the UI configuration category", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const category = architectureDecisionCatalog.configurationCategories.ui;
    expect(category.modules).toEqual(expect.arrayContaining(["styling", "global-styles"]));
    expect(architectureDecisionCatalog.modules["global-styles"]).toMatchObject({
      scope: "repository", extension: "global-styles",
    });
    expect(architectureDecisionCatalog.decisions["global-style-organization"]).toMatchObject({
      scope: "repository", module: "global-styles", requires: "global-styles",
    });

    const globalNode = reference.nodes.find((node) => node.owner === "repository" && node.module === "global-styles");
    const options = getArchitectureOptions(reference, globalNode!);
    expect(options.scope).toBe("repository");
    expect(options.extensions.find(({ id }) => id === "global-styles")?.current.enabled).toBe(true);
    const organization = options.decisions.find(({ id }) => id === "global-style-organization");
    expect(organization?.options.map(({ value }) => value))
      .toEqual(["single-file", "split"]);
    expect(organization?.options.every(({ available }) => available)).toBe(true);
  });

  it("resolves app layout and shared UI as independent component owners", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const node = (nodeId: string) => reference.nodes.find((entry) => entry.nodeId === nodeId);

    expect(node("repository.app-layout")).toMatchObject({
      path: "src/app/layout", role: "ui", uiRole: "components", inheritRules: false, presence: "optional",
    });
    expect(node("repository.shared-ui-components")).toMatchObject({
      path: "src/shared/ui/components", role: "ui", uiRole: "components", presence: "optional",
    });
    expect(node("repository.shared-ui-hooks")).toMatchObject({
      path: "src/shared/ui/hooks", role: "ui", uiRole: "hooks", presence: "optional",
    });
    expect(node("repository.global-styles")).toMatchObject({
      path: "src/shared/ui/styles/globals.css", kind: "file", role: "ui", contentKind: "base", presence: "required",
    });
  });

  it("keeps global style entry optional while preserving always-on local style policies", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "global-styles": false },
    } });
    expect(reference.nodes.some(({ nodeId }) => nodeId === "repository.global-styles")).toBe(false);
    const effects = Object.fromEntries(styleEffects(reference).map(({ definitionId, applicability }) => [definitionId, applicability]));
    expect(effects).toMatchObject({
      "style-placement": "applicable",
      "style-local-module": "applicable",
      "style-local-scope": "applicable",
      "style-owner-import": "applicable",
      "style-bootstrap-global": "out-of-scope",
      "style-global-import": "out-of-scope",
    });
    expect(styleEffects(reference).find(({ definitionId }) => definitionId === "style-placement")!.parameters)
      .toMatchObject({ activation: "styling", organization: "single-file" });
  });

  it("adds only optional split fragments and keeps globals.css as the entry", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      decisions: { "global-style-organization": "split" },
    } });
    expect(reference.nodes.find(({ nodeId }) => nodeId === "repository.global-styles")!.path)
      .toBe("src/shared/ui/styles/globals.css");
    expect(reference.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "repository.global-styles-tokens", path: "src/shared/ui/styles/tokens.css", presence: "optional" }),
      expect.objectContaining({ nodeId: "repository.global-styles-reset", path: "src/shared/ui/styles/reset.css", presence: "optional" }),
    ]));
  });

  it("projects repository style contracts onto feature UI paths as unexecuted metadata", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const model = resolveArchitecturePolicyModel({ references: [reference] });
    for (const path of ["src/features/orders/ui/components", "src/features/orders/ui/components/test.module.css"]) {
      const inspection = getArchitecturePolicyInspection(model, { path, kind: path.endsWith(".css") ? "file" : "directory" });
      const styles = inspection.effects.filter(({ effect }) => effect.module === "styling");
      expect(styles.map(({ effect }) => effect.definitionId)).toEqual(expect.arrayContaining([
        "style-placement", "style-local-module", "style-local-scope", "style-owner-import",
      ]));
      expect(styles.every(({ effect, coverage, execution }) => effect.scope === "repository" &&
        effect.owner === "repository" && coverage.every((entry) => entry === null) && execution === null)).toBe(true);
      expect(styles.every(({ evaluation }) => evaluation.permission === "conditional")).toBe(true);
    }
  });

  it("projects repository-wide style checks at misplaced styles and non-UI importers", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const model = resolveArchitecturePolicyModel({ references: [reference] });
    const inspect = (path: string) => getArchitecturePolicyInspection(model, { path, kind: "file" });
    const rulesAt = (path: string) => inspect(path).effects.map(({ effect }) => effect.checks.map(({ rule }) => rule)).flat();

    const misplacedStylesheet = inspect("src/features/orders/domain/bad.css");
    expect(rulesAt("src/features/orders/domain/bad.css")).toEqual(expect.arrayContaining([
      "STYLE-001", "STYLE-004", "STYLE-006",
    ]));
    expect(rulesAt("src/features/orders/domain/bad.css")).not.toEqual(expect.arrayContaining(["STYLE-002", "STYLE-003"]));
    expect(misplacedStylesheet.effects.filter(({ effect }) => ["STYLE-001", "STYLE-004", "STYLE-006"].some((rule) =>
      effect.checks.some((check) => check.rule === rule))).every(({ evaluation, coverage, execution }) =>
      evaluation.permission === "conditional" && coverage.every((entry) => entry === null) && execution === null)).toBe(true);

    for (const path of ["src/features/orders/domain/importer.ts", "src/shared/lib/importer.ts"]) {
      const inspection = inspect(path);
      const rules = rulesAt(path);
      expect(rules).toEqual(expect.arrayContaining(["STYLE-004", "STYLE-006"]));
      expect(rules).not.toEqual(expect.arrayContaining(["STYLE-002", "STYLE-003"]));
      expect(inspection.effects.every(({ evaluation, coverage, execution }) =>
        evaluation.permission === "conditional" && coverage.every((entry) => entry === null) && execution === null)).toBe(true);
    }

    const unownedStylesheet = inspect("src/unowned.css");
    expect(unownedStylesheet.status).toBe("available");
    expect(rulesAt("src/unowned.css")).toEqual(expect.arrayContaining(["STYLE-001", "STYLE-004", "STYLE-006"]));
    expect(unownedStylesheet.effects.every(({ evaluation, execution }) =>
      evaluation.permission === "conditional" && execution === null)).toBe(true);
  });
});
