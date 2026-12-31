import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "#src/public/architecture.js";
import { seedConfiguration } from "#tests/support/seed-json.js";

function generated({ engine = "react", selectors = "colocated", binding = "hooks", access = "actions", root = "client", featureNames = ["orders"], starters = true }: {
  engine?: "react" | "zustand" | "custom"; selectors?: "colocated" | "directory"; binding?: "hooks" | "direct";
  access?: "actions" | "direct"; root?: string; featureNames?: string[]; starters?: boolean;
} = {}) {
  return createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root } },
    featureNames,
    selection: { starters },
    architecture: {
      extensions: { "global-state": true },
      decisions: {
        "global-state-engine": engine,
        "global-state-selectors": selectors,
        "global-state-binding": binding,
        "global-state-access": access,
      },
    },
  }));
}

const files = (project: ReturnType<typeof createSeedProject>): Record<string, string> => Object.fromEntries(project.entries
  .filter((entry) => entry.kind === "file").map((entry) => [entry.path, entry.content!]));

function parseSources(output: Record<string, string>) {
  for (const [path, content] of Object.entries(output).filter(([path]) => /\.tsx?$/.test(path))) {
    const { diagnostics = [] } = ts.transpileModule(content, {
      fileName: path,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.Preserve },
    });
    expect(diagnostics, path).toEqual([]);
  }
}

describe("repository global-state seed runtime", () => {
  it("keeps new designs minimal unless starters are selected", () => {
    const output = files(generated({ starters: false }));
    expect(output["client/src/app/main.ts"]).not.toContain("GlobalStateProvider");
    expect(output["client/src/app/state/store/state.ts"]).toBeUndefined();
    expect(output["client/src/app/providers/global-state/global-state-provider.tsx"]).toBeUndefined();
  });

  it("mounts one native React provider above multiple feature views", () => {
    const output = files(generated({ featureNames: ["orders", "billing"] }));
    const main = output["client/src/app/main.ts"];
    expect(main).toContain("GlobalStateProvider");
    expect(main.match(/createElement\(GlobalStateProvider/g)).toHaveLength(1);
    expect(main).toContain("createElement(GreetingFeature,");
    expect(main).toContain("GreetingFeature as Feature0");
    expect(main).toContain("createElement(Feature0,");
    const config: unknown = seedConfiguration(Object.entries(output).map(([path, content]) => ({ path, content })));
    expect(config).toHaveProperty(["applications", "client", "rules", "API-023", "exceptions"], ["client/src/app/main.ts"]);
    expect(output["client/src/app/state/store/state.ts"]).toContain("reduceGlobalState");
    expect(output["client/src/app/hooks/global-state/use-global-state.ts"]).toContain("global-state-binding=hooks");
    const provider = output["client/src/app/providers/global-state/global-state-provider.tsx"];
    expect(provider).toContain("useReducer");
    expect(provider).toContain("useMemo(() => ({ state, dispatch }), [state, dispatch])");
    expect(provider).toContain("<GlobalStateContext.Provider value={value}>");
    parseSources(output);
  });

  it("uses resolved source roots and emits directory selectors", () => {
    const output = files(generated({ selectors: "directory", root: "web/client" }));
    expect(output["web/client/src/app/state/selectors/selectors.ts"]).toContain("selectWorkspaceId");
    expect(output["web/client/src/app/state/store/state.ts"]).not.toContain("selectWorkspaceId");
    expect(output["web/client/src/app/hooks/global-state/use-global-state.ts"])
      .toContain('from "@/app/state/selectors/selectors.js"');
    parseSources(output);
  });

  it("supports Zustand selector, binding and access choices and avoids module singletons", () => {
    const output = files(generated({ engine: "zustand", selectors: "directory", binding: "direct", access: "direct" }));
    expect(output["client/src/app/state/store/state.ts"]).toContain("export function createGlobalState()");
    expect(output["client/src/app/state/store/state.ts"]).toContain("global-state-access=direct");
    expect(output["client/src/app/providers/global-state/global-state-provider.tsx"]).toContain("useState(createGlobalState)");
    expect(output["client/src/app/providers/global-state/global-state-provider.tsx"]).not.toContain("export const store");
    expect(output["client/src/app/global-state-panel.tsx"]).toContain("global-state-binding=direct");
    expect(output["client/src/app/state/selectors/selectors.ts"]).toContain("selectSidebarCollapsed");
    expect(JSON.parse(output["client/package.json"])).toHaveProperty("dependencies.zustand", expect.stringMatching(/.+/));
    parseSources(output);
  });

  it("does not generate runtime files for the contract-only custom engine", () => {
    const output = files(generated({ engine: "custom" }));
    expect(Object.keys(output).some((path) => path.includes("global-state-provider"))).toBe(false);
    expect(output["client/src/app/main.ts"]).not.toContain("GlobalStateProvider");
  });
});
