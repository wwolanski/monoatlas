import { createLibraryEslintConfigs } from "#src/features/analysis/infrastructure/eslint/library-eslint-config.js";
import { createPortableUiConfigs } from "#src/features/analysis/infrastructure/eslint/portable-ui-config.js";
import { libraryImportChecks } from "#src/features/architecture/contracts.js";
import { portableScopes, type RepositoryModel } from "#src/features/architecture/index.js";
import { repositoryLibraryIntegrations, rootToolingConfigGlob } from "#src/features/repository/observations.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";

import type { Linter } from "eslint";

interface Options {
  root: string;
  pkg?: RepositoryModel["packages"][number] | null;
  application?: RepositoryModel["applications"][number] | null;
  manifest?: string[];
  ignores?: string[];
  respectGitignore?: boolean;
  toolingEntries?: readonly string[];
  ruleControls?: object;
}

function sourceGlob(root: string) {
  return (root === "." ? "" : root + "/") + "**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}";
}

/** Only an owner's own declarations select library checks. The local plugin
 * and source parser are installed by the surrounding workspace config. */
export function createPortableEslintConfigs({ root, pkg, application, manifest = [], ignores: excluded = [], toolingEntries = [], ruleControls = {}, respectGitignore }: Options): Linter.Config[] {
  const source = application?.profile.id === "node-server" ? application.paths.source : pkg?.policy.enabled ? pkg.root : null;
  if (!source) return [];
  const prefix = source === "." ? "" : source + "/";
  const ignores = pkg ? [...excluded, ...toolingEntries.map((entry) => prefix + entry),
    prefix + rootToolingConfigGlob] : excluded;
  const scopes = portableScopes({ pkg, application });
  const integrations = repositoryLibraryIntegrations({ root, paths: {}, portableScopes: scopes, respectGitignore });
  const controls = normalizeRuleControls(ruleControls);
  const configs: Linter.Config[] = [{
    name: "monoatlas/portable-integrations", files: [sourceGlob(source)], ignores,
    settings: { monoatlas: { root, portableScopes: scopes, libraryIntegrations: integrations } },
    rules: Object.fromEntries(Object.keys(libraryImportChecks).map((key) => ["local/" + key, "error"])),
  }];
  for (const scope of scopes) {
    if (!scope.portable) continue;
    const enabled = scope.portable.extensions;
    if (scope.layers.domain && (enabled["workflow-state"] || enabled["client-state"] || enabled["ui-state"])) {
      configs.push({ name: "monoatlas/portable-domain/" + scope.name, files: [scope.layers.domain, ...(scope.layers.shared ? [scope.layers.shared] : [])].map(sourceGlob), ignores,
        rules: { "local/portable-domain-state-boundary": "error",
          ...(enabled["client-state"] ? { "local/portable-domain-store-boundary": "error" as const } : {}) } });
    }
    if (enabled["workflow-state"]) {
      configs.push({ name: "monoatlas/workflow/" + scope.name, files: [sourceGlob(scope.root)], ignores,
        rules: { "local/state-001": "error", "local/state-005": "error", "local/boundary-027": "error",
          "local/boundary-028": "error", "local/boundary-032": "error" } });
    }
    if (pkg) configs.push(...createPortableUiConfigs(scope, { root, ruleControls: controls, ignores }));
  }
  return [...configs, ...createLibraryEslintConfigs(integrations, { manifest, ignores, ruleControls: controls, root }) as Linter.Config[]];
}
