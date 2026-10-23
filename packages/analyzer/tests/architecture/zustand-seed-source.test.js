import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@/architecture/index.js";

function generated({ selector = "colocated", binding = "hooks", access = "actions", examples = true, nativeUi = false, root = "client" } = {}) {
  return createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root } },
    featureNames: ["orders"],
    architecture: {
      extensions: { "client-state": true, "ui-state": true },
      decisions: {
        "state-engine": "zustand", "state-binding": binding, "state-access": access, "state-selectors": selector,
        "ui-state-engine": nativeUi ? "react" : "zustand", "ui-state-binding": nativeUi ? "hooks" : binding,
        "ui-state-access": nativeUi ? "actions" : access, "ui-state-selectors": selector,
      },
    },
    selection: { examples: examples ? [
      { id: "cart-state", owner: "orders" },
      { id: nativeUi ? "product-filters" : "order-draft", owner: "orders" },
    ] : [] },
  }));
}

const files = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content]));

describe("Zustand seed runtime", () => {
  it("generates runnable instance factories, providers and consumer APIs without optional examples", () => {
    const project = generated({ examples: false });
    const output = files(project);
    const app = output["client/src/features/orders/application/state/store/store.ts"];
    const ui = output["client/src/features/orders/ui/state/store/state.ts"];
    expect(app).toContain("export function createApplicationState()");
    expect(ui).toContain("export function createUiState()");
    expect(app).toContain("createStore<ApplicationState>()((set)");
    expect(app).toContain("reset: () => set({ selectedItemId: null })");
    expect(ui).toContain('reset: () => set({ draftText: "" })');
    expect(app + ui).not.toMatch(/from "react"|useStore|export const \w+ = createStore/);
    expect(output["client/src/features/orders/ui/providers/application-state/application-state-provider.tsx"]).toContain("useState(createApplicationState)");
    expect(output["client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx"]).toContain("useState(createUiState)");
    expect(output["client/src/features/orders/composition/state-scope.tsx"])
      .toContain("<ScopedProvider0_0><ScopedProvider0_1>{children}</ScopedProvider0_1></ScopedProvider0_0>");
    expect(output["client/src/features/orders/index.ts"]).toContain("FeatureStateScope");
    expect(output["client/src/features/orders/index.ts"]).not.toContain("ApplicationStateProvider");
    expect(output["client/src/features/orders/index.ts"]).not.toContain("UiStateProvider");
    expect(output["client/src/features/orders/ui/hooks/application-state/use-application-state.ts"])
      .toContain("useStore(useApplicationStore(), selectSelectedItemId)");
    expect(output["client/src/features/orders/ui/components/application-state-panel.tsx"]).toContain("Select first item");
    expect(output["client/src/features/orders/ui/components/ui-state-panel.tsx"]).toContain("Empty draft");
    expect(project.entries.filter((entry) => entry.templateId === "seed.runtime.zustand")
      .every((entry) => entry.contentKind === "starter" && entry.required === false && entry.exampleSet === undefined)).toBe(true);
    const knip = JSON.parse(output[".repoatlas/knip.json"]);
    expect(knip.entry).toContain("client/src/features/orders/ui/hooks/application-state/use-application-state.ts");
    expect(JSON.parse(output["package.json"]).dependencies.zustand).toBe("5.0.15");
  });

  it.each(["colocated", "directory"].flatMap((selector) => ["hooks", "direct"].flatMap((binding) =>
    ["actions", "direct"].map((access) => ({ selector, binding, access })))))(
    "respects $selector selectors, $binding bindings and $access writes", ({ selector, binding, access }) => {
      const output = files(generated({ selector, binding, access, examples: false }));
      const filename = selector === "directory" ? "selectors/selectors.ts" : "store/store.ts";
      const model = output["client/src/features/orders/application/state/store/store.ts"];
      const appPath = selector === "colocated" ? "application/state/store/store.ts" : `application/state/${filename}`;
      expect(output[`client/src/features/orders/${appPath}`]).toContain("selectSelectedItemId");
      expect(model).toContain("state-engine=zustand");
      expect(model).toContain(`state-access=${access}`);
      expect(model).toContain(`state-selectors=${selector}`);
      const uiStateFile = selector === "colocated" ? "ui/state/store/state.ts" : `ui/state/${filename}`;
      expect(output[`client/src/features/orders/${uiStateFile}`]).toContain("selectDraftText");
      const panel = output["client/src/features/orders/ui/components/application-state-panel.tsx"];
      expect(panel).toContain('actions.selectItem("item-1")');
      for (const [name, contextPath] of [
        ["Application", "ui/providers/application-state/application-state-context.ts"],
        ["Ui", "ui/providers/ui-state/ui-state-context.ts"],
      ]) {
        const api = access === "direct" ? `StoreApi<${name}State>`
          : `Pick<StoreApi<${name}State>, "getState" | "getInitialState" | "subscribe">`;
        expect(output[`client/src/features/orders/${contextPath}`]).toContain(`createContext<${api} | null>`);
        const contractPrefix = name === "Application" ? "state" : "ui-state";
        expect(output[`client/src/features/orders/${contextPath}`]).toContain(`${contractPrefix}-binding=${binding}; ${contractPrefix}-access=${access}`);
        expect(output[`client/src/features/orders/${contextPath}`]).toContain("provider instance's store");
        if (binding === "hooks") {
          const segment = name === "Application" ? "application-state" : "ui-state";
          expect(output[`client/src/features/orders/ui/hooks/${segment}/use-${segment}.ts`])
            .toContain(`function use${name}Store(): ${api}`);
          expect(output[`client/src/features/orders/ui/hooks/${segment}/use-${segment}.ts`]).toContain("state-binding=hooks");
        }
      }
      if (binding === "hooks") {
        expect(panel).toContain("useSelectedItemId()");
        expect(panel).not.toContain('from "zustand"');
      } else {
        expect(panel).toContain("useStore(store, selectSelectedItemId)");
        expect(output["client/src/features/orders/ui/hooks/application-state/use-application-state.ts"]).toBeUndefined();
      }
      for (const [path, content] of Object.entries(output).filter(([path]) => /\.tsx?$/.test(path))) {
        const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
        expect(source.parseDiagnostics.map((diagnostic) => diagnostic.messageText), path).toEqual([]);
      }
    },
  );

  it("keeps native React UI state and application Zustand within the same feature lifetime", () => {
    const project = generated({ nativeUi: true });
    const output = files(project);
    expect(output["client/src/features/orders/ui/providers/application-state/_cart-state.application-state-provider.example.tsx"])
      .toContain("useState(createApplicationState)");
    expect(output["client/src/features/orders/ui/providers/ui-state/_product-filters.ui-state-provider.example.tsx"])
      .toContain("useReducer(uiStateReducer");
    expect(output["client/src/features/orders/ui/components/greeting-form.tsx"]).toContain('const [name, setName] = useState("");');
    expect(output["client/src/features/orders/ui/components/greeting-form.tsx"]).not.toContain("useUiState()");
    expect(output["client/src/features/orders/composition/greeting-feature.tsx"]).toContain("<ApplicationStatePanel />");
    expect(output["client/src/features/orders/composition/greeting-feature.tsx"]).toContain("<ProductFilters />");
    expect(project.entries.filter((entry) => entry.templateId === "seed.runtime.zustand")
      .filter((entry) => entry.owner === "orders")
      .every((entry) => entry.exampleSet === "cart-state" && entry.contentKind === "example" && Array.isArray(entry.provenance))).toBe(true);
  });

  it.each(["colocated", "directory"].flatMap((selector) => ["hooks", "direct"].flatMap((binding) =>
    ["actions", "direct"].map((access) => ({ selector, binding, access })))))(
    "keeps cart item shape inside its state contract for $selector selectors, $binding bindings and $access writes",
    ({ selector, binding, access }) => {
      const output = files(generated({ selector, binding, access }));
      const contract = "@/features/orders/application/state/store/_cart-state.state.types.example.js";
      const stateTypes = output["client/src/features/orders/application/state/store/_cart-state.state.types.example.ts"];
      const store = output["client/src/features/orders/application/state/store/_cart-state.store.example.ts"];
      expect(stateTypes).toContain("interface CartLine");
      expect(stateTypes).not.toContain("export interface CartLine");
      expect(store).not.toContain("CartLine");
      expect(store).toContain(`import type { ApplicationState } from "${contract}";`);
      if (selector === "colocated") expect(store).toContain('ApplicationState["items"]');
      if (selector === "directory") {
        const selectors = output["client/src/features/orders/application/state/selectors/_cart-state.selectors.example.ts"];
        expect(selectors).toContain(`import type { ApplicationState } from "${contract}";`);
        expect(selectors).toContain('ApplicationState["items"]');
        expect(selectors).not.toContain("CartLine");
      }
      if (binding === "hooks") {
        const hook = output["client/src/features/orders/ui/hooks/application-state/_cart-state.use-application-state.example.ts"];
        expect(hook).toContain(`import type { ApplicationState } from "${contract}";`);
        expect(hook).toContain('ApplicationState["items"]');
        expect(hook).not.toContain("CartLine");
      }
    },
  );

  it("uses resolved source paths for imports and entrypoints", () => {
    const output = files(generated({ examples: false, root: "web/client" }));
    expect(output["web/client/src/features/orders/ui/providers/application-state/application-state-provider.tsx"])
      .toContain('from "@/features/orders/application/state/store/store.js"');
    expect(JSON.parse(output[".repoatlas/knip.json"]).entry)
      .toContain("web/client/src/features/orders/ui/hooks/application-state/use-application-state.ts");
  });
});
