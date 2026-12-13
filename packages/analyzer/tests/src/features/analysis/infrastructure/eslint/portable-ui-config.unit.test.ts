import { describe, expect, it } from "vitest";

import { createPortableUiConfigs } from "#src/features/analysis/infrastructure/eslint/portable-ui-config.js";
import { createPortableArchitecture, type PortableScope } from "#src/features/architecture/index.js";

function portableScope(extensions: { ui?: boolean; react?: boolean; "client-state"?: boolean; "ui-state"?: boolean }) {
  return {
    name: "ui-kit", root: "packages/ui-kit",
    layers: { domain: "packages/ui-kit/src/domain", application: "packages/ui-kit/src/application",
      infrastructure: "packages/ui-kit/src/infrastructure", ui: "packages/ui-kit/src/ui", composition: "packages/ui-kit/src/composition" },
    portable: createPortableArchitecture(extensions), reference: null,
  } satisfies PortableScope;
}

describe("portable UI ESLint configuration", () => {
  it("keeps React rules opt-in for browser UI libraries", () => {
    const configs = createPortableUiConfigs(portableScope({ ui: true, react: false }), { root: "/repo" });

    expect(configs.map(({ name }) => name)).toContain("monoatlas/portable-ui/ui-kit");
    expect(configs.map(({ name }) => name)).not.toContain("monoatlas/portable-react/ui-kit");
    expect(configs.find(({ name }) => name === "monoatlas/portable-ui/ui-kit")?.files).toEqual([
      "packages/ui-kit/src/ui/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
    ]);
    expect(configs.find(({ name }) => name === "monoatlas/portable-ui/ui-kit")?.rules).not.toHaveProperty("local/ui-hook-placement");
  });

  it("scopes React checks to the declared UI layer and state checks to the whole owner", () => {
    const configs = createPortableUiConfigs(portableScope({ ui: true, react: true, "client-state": true, "ui-state": true }), { root: "/repo" });

    expect(configs.find(({ name }) => name === "monoatlas/portable-react/ui-kit")?.files).toEqual([
      "packages/ui-kit/src/ui/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
    ]);
    expect(configs.find(({ name }) => name === "monoatlas/portable-state/ui-kit")?.files).toEqual([
      "packages/ui-kit/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
    ]);
    expect(configs.find(({ name }) => name === "monoatlas/portable-state/ui-kit")?.rules).toHaveProperty("local/state-001", "error");
    expect(configs.every(({ settings }) => !settings || !("monoatlas" in settings))).toBe(true);
  });
});
