import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@/architecture/index.js";

function generated({ selector = "colocated", examples = false, engine = "react", excluded = [] } = {}) {
  const featureNames = ["orders"];
  return createSeedProject(createSeedDesign({
    featureNames,
    architecture: {
      extensions: { "ui-state": true },
      decisions: {
        "ui-state-engine": engine,
        "ui-state-binding": "hooks",
        "ui-state-access": "actions",
        "ui-state-selectors": selector,
      },
    },
    selection: {
      excluded,
      ...(examples ? { examples: [{ id: "react-ui-state", owner: "orders" }] } : {}),
    },
  }));
}

function files(project) {
  return Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
    .map((entry) => [entry.path, entry.content]));
}

describe("native React UI-state seed runtime", () => {
  it("generates a pure model and separate provider, context, binding and feature scope without requiring a demo", () => {
    const project = generated();
    const output = files(project);

    expect(output["src/features/orders/ui/state/state.ts"]).toContain("export function uiStateReducer");
    expect(output["src/features/orders/ui/state/state.ts"]).toContain("selectedItemId: string | null");
    expect(output["src/features/orders/ui/state/state.ts"]).not.toMatch(/from ["']react["']/);
    expect(output["src/features/orders/ui/state/runtime/ui-state-context.ts"]).toContain("createContext<UiStateContextValue | null>");
    expect(output["src/features/orders/ui/state/runtime/ui-state-provider.tsx"]).toContain("useReducer(uiStateReducer");
    expect(output["src/features/orders/ui/hooks/ui-state/use-ui-state.ts"]).toContain("useUiState must be rendered inside UiStateProvider");
    expect(output["src/features/orders/composition/ui-state-scope.tsx"]).toContain("UiStateProvider>{children}");
    expect(output["src/features/orders/index.ts"]).toContain("FeatureUiStateScope");
    expect(output["src/app/main.ts"]).toContain("FeatureStateScope0");
    expect(output["src/features/orders/ui/components/greeting-form.tsx"])
      .toContain('import { useUiState } from "@/features/orders/ui/hooks/ui-state/use-ui-state.js";');
    expect(output["src/features/orders/ui/components/greeting-form.tsx"])
      .toContain("const { draftText: name, actions } = useUiState();");
    expect(output["src/features/orders/ui/components/greeting-form.tsx"])
      .toContain("const setName = actions.editDraft;");
    expect(output["src/features/orders/ui/components/greeting-form.tsx"])
      .not.toContain('const [name, setName] = useState("");');
    expect(output["src/features/orders/ui/components/state-selection-panel.tsx"]).toBeUndefined();
  });

  it.each([
    ["colocated", "src/features/orders/ui/state/state.ts"],
    ["file", "src/features/orders/ui/state/selectors.ts"],
    ["directory", "src/features/orders/ui/state/selectors/selectors.ts"],
  ])("generates the native selectors in the selected %s layout", (selector, selectorPath) => {
    const output = files(generated({ selector, examples: true }));

    expect(output[selectorPath]).toContain("selectSelectedItemId");
    expect(output[selectorPath]).toContain("selectDraftText");
    expect(output["src/features/orders/ui/hooks/ui-state/use-ui-state.ts"])
      .toContain("selectHasSelection");
    expect(output["src/features/orders/ui/components/state-selection-panel.tsx"])
      .toContain("hasSelection");
    expect(output["src/features/orders/ui/components/state-draft-panel.tsx"])
      .toContain("actions.editDraft(event.target.value)");
    expect(output["src/features/orders/composition/ui-state-demo.tsx"])
      .toContain("StateSelectionPanel");
    expect(output["src/features/orders/composition/greeting-feature.tsx"])
      .toContain("<UiStateDemo />");
  });

  it("does not generate a native runtime for contract-only state engines or a disabled extension", () => {
    const contractOnly = files(generated({ engine: "zustand" }));
    const disabled = files(createSeedProject(createSeedDesign({ featureNames: ["orders"] })));

    expect(disabled["src/features/orders/ui/components/greeting-form.tsx"])
      .toContain('const [name, setName] = useState("");');
    expect(disabled["src/features/orders/ui/components/greeting-form.tsx"]).not.toContain("useUiState");
    expect(contractOnly["src/features/orders/ui/components/greeting-form.tsx"])
      .toContain('const [name, setName] = useState("");');
    expect(contractOnly["src/features/orders/ui/state/runtime/ui-state-provider.tsx"]).toBeUndefined();
    expect(disabled["src/features/orders/ui/state/runtime/ui-state-provider.tsx"]).toBeUndefined();
    expect(disabled["src/features/orders/composition/ui-state-scope.tsx"]).toBeUndefined();
  });

  it.each([
    ["model", "colocated", "feature.ui-state.definition"],
    ["file selectors", "file", "feature.ui-state-selectors.file.feature-selectors-file"],
    ["directory selectors", "directory", "feature.ui-selectors-directory"],
  ])("rejects excluding the active native %s source file", (_label, selector, nodeId) => {
    expect(() => generated({
      selector,
      excluded: [{ nodeId, owner: "orders" }],
    })).toThrow(/Keep .*selected/);
  });

  it("allows contract-only state exclusions and preserves exclusions for inactive selector choices", () => {
    const model = { nodeId: "feature.ui-state.definition", owner: "orders" };
    const selectorFile = {
      nodeId: "feature.ui-state-selectors.file.feature-selectors-file",
      owner: "orders",
    };
    const custom = generated({ engine: "custom", excluded: [model] });
    expect(custom.design.selection.excluded).toContainEqual(model);
    expect(files(custom)["src/features/orders/ui/state/state.ts"]).toBeUndefined();
    expect(files(custom)["src/features/orders/ui/state/runtime/ui-state-provider.tsx"]).toBeUndefined();

    const colocated = generated({ selector: "colocated", excluded: [selectorFile] });
    expect(colocated.design.selection.excluded).toContainEqual(selectorFile);
    expect(files(colocated)["src/features/orders/ui/state/selectors.ts"]).toBeUndefined();
    expect(() => generated({ selector: "file", excluded: [selectorFile] })).toThrow(/Keep .*selected/);
  });
});
