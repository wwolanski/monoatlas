import fs from "node:fs";
import path from "node:path";

import { CODEGRAPH_GITIGNORE_PATH } from "#src/features/architecture/primitives.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
import { loadConfigurationFiles } from "#src/features/configuration/node.js";
import { detectRepositoryLayout } from "#src/features/configuration/workspace.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import type { RepositorySelection } from "#src/features/repository/selection.js";
import { renderGeneratedTestingGuide } from "#src/features/seed/domain/generation/testing-guide.js";
import type { SeedScaffoldLayout } from "#src/features/seed/domain/scaffold-layout.types.js";
import { createScaffoldConfig, createScaffoldEslintTsconfig, createScaffoldTsconfig } from "#src/features/seed/infrastructure/generation/discovered-tooling.js";
import { parseScaffoldFile } from "#src/features/seed/infrastructure/workspace/scaffold-state.js";
import { createScaffoldKnipConfig, ensureCodeGraphGitignore, installFrontendCheckScript, SCAFFOLD_FILES, writeScaffoldFiles } from "#src/features/seed/infrastructure/workspace/scaffold.js";

export const CUSTOM_RULES_DIR = ".monoatlas";

export function getScaffoldFiles(
  repositoryRoot: string,
  layout: SeedScaffoldLayout = detectRepositoryLayout(repositoryRoot),
  selection?: RepositorySelection,
): Record<string, string> {
  const scaffoldLayout = { ...layout };
  const files: Record<string, string> = {
    ...SCAFFOLD_FILES,
    "config.yaml": createScaffoldConfig(scaffoldLayout, repositoryRoot, selection),
    "knip.json": createScaffoldKnipConfig(scaffoldLayout, repositoryRoot),
  };
  if (scaffoldLayout.usesFallbackTsconfig) {
    files["tsconfig.json"] = createScaffoldTsconfig(scaffoldLayout);
  } else {
    files["tsconfig.eslint.json"] = createScaffoldEslintTsconfig(scaffoldLayout);
  }
  return files;
}

export function ensureCustomRulesScaffold(
  root = process.cwd(),
  { installScripts = false } = {},
): { directory: string; configPath: string; entryPath: string; created: string[]; updated: string[]; packageScripts: string[]; layout: SeedScaffoldLayout; } {
  const repositoryRoot = resolveRepositoryRoot(root);
  const directory = path.resolve(repositoryRoot, CUSTOM_RULES_DIR);
  const layout: SeedScaffoldLayout = detectRepositoryLayout(repositoryRoot);
  const files = getScaffoldFiles(repositoryRoot, layout);
  if (!fs.existsSync(path.join(directory, "AGENTS.md"))) {
    const declaration = fs.existsSync(path.join(directory, "config.yaml"))
      ? loadConfigurationFiles(repositoryRoot).parsed
      : parseScaffoldFile("config.yaml", files["config.yaml"]);
    files["AGENTS.md"] = renderGeneratedTestingGuide(resolveRepositoryConfig(declaration, repositoryRoot).testingSystem);
  }
  const { created, updated } = writeScaffoldFiles(directory, layout, files);
  if (ensureCodeGraphGitignore(repositoryRoot)) updated.push(CODEGRAPH_GITIGNORE_PATH);
  const packageScript = installScripts
    ? installFrontendCheckScript(repositoryRoot, layout)
    : null;
  return {
    directory,
    configPath: path.join(directory, "config.yaml"),
    entryPath: path.join(directory, "index.js"),
    created,
    updated,
    packageScripts: packageScript ? [packageScript] : [],
    layout,
  };
}
