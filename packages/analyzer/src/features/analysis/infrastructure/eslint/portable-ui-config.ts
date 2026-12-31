import { createReactEslintConfig } from "#src/features/analysis/infrastructure/eslint/react-eslint-config.js";
import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { uiTransformPlacementRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js";
import type { PortableScope } from "#src/features/architecture/index.js";

import type { Linter } from "eslint";

interface PortableUiConfigOptions {
  root?: string;
  ruleControls?: object;
  ignores?: string[];
}

const sourceGlob = (root: string) => `${root.replace(/\\/g, "/").replace(/\/$/, "")}/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}`;

/**
 * Add only the UI executors selected by this portable module's extension
 * declarations. React checks stay opt-in, so browser-only packages do not
 * inherit React rules merely because they contain TSX or UI code.
 */
export function createPortableUiConfigs(
  scope: PortableScope,
  { root = process.cwd(), ruleControls = {}, ignores = [] }: PortableUiConfigOptions = {},
): Linter.Config[] {
  const portable = scope.portable;
  if (!portable) return [];

  const uiRoot = scope.layers.ui ?? scope.root;
  const files = [sourceGlob(uiRoot)];
  const configs: Linter.Config[] = [];

  if (portable.extensions.ui) {
    configs.push({
      name: `monoatlas/portable-ui/${scope.name}`,
      files,
      ...(ignores.length ? { ignores } : {}),
      rules: {
        ...(portable.extensions.react ? { "local/ui-hook-placement": "error" } : {}),
        "local/ui-model-placement": "error",
        "local/state-023": "warn",
        "local/state-024": "warn",
        ...Object.fromEntries(Object.keys(uiTransformPlacementRules).map((name) => [`local/${name}`, "warn"])),
        ...Object.fromEntries(Object.keys(uiModelPurityRules).map((name) => [`local/${name}`, "error"])),
      },
    });
  }

  const stateChecks = portable.extensions["client-state"] || portable.extensions["ui-state"];
  const reactLocalState = portable.extensions.ui && portable.extensions.react;
  if (stateChecks || reactLocalState) {
    const stateRules = stateChecks ? {
      ...Object.fromEntries(Object.keys(engineRules).filter((name) => name !== "boundary-026").map((name) => [`local/${name}`, "error"])),
      ...Object.fromEntries(Object.keys(accessRules).map((name) => [`local/${name}`, "error"])),
      "local/selector-runtime-dependencies": "error",
      "local/selector-external-effects": "error",
      "local/selector-input-mutation": "error",
      "local/zustand-selected": "error",
      "local/zustand-stable-selector": "error",
      "local/zustand-atomic-selector": "error",
    } : {};
    configs.push({
      name: `monoatlas/portable-state/${scope.name}`,
      files: [sourceGlob(scope.root)],
      ...(ignores.length ? { ignores } : {}),
      rules: { ...stateRules, ...(reactLocalState ? Object.fromEntries(Object.keys(localStateRules).map((name) => [`local/${name}`, "error"])) : {}) },
    });
  }

  if (portable.extensions.react) {
    const config = createReactEslintConfig({ files, ruleControls, root });
    configs.push({
      ...config,
      name: `monoatlas/portable-react/${scope.name}`,
      ...(ignores.length ? { ignores } : {}),
    });
  }

  return configs;
}
