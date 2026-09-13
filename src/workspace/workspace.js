import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { resolveRepositoryRoot } from "./repository-root.js";

export const CUSTOM_RULES_DIR = ".repoatlas";

const SCAFFOLD_FILES = {
  "README.md": `# Repository-specific RepoAtlas rules

This directory belongs to this repository. It is never part of the shared
\`repoatlas\` package.

Connect the shared package:

\`\`\`bash
npm link repoatlas --no-save
\`\`\`
Run the link command from the repository root (the directory containing
\`package.json\`, or the Git root for a monorepo). \`repoatlas lint\` injects
the bundled flat config, so the consumer does not need a root
\`eslint.config.js\`. Configure shared paths and policies in \`config.yaml\`;
use \`extendConfig\` below only for repository-owned additions.

- Keep one rule or repository check per file.
- Export the composed extension as the default export from \`index.js\`.
- Use \`defineRepoExtension\` and \`defineMessage\` from
  \`repoatlas/extension\`.
- Put repository-root-relative paths and TypeScript scope in \`config.yaml\`.
- Set \`features\`, \`packages\`, or \`tests\` to \`null\` when that optional
  directory does not exist.
- Declare packages imported only by custom rules in this repository's
  \`package.json\`.

An extension can provide \`registry\`, \`rules\`, \`checks\`, and an
\`extendConfig({ config, context, registry })\` callback. The callback must
return the final flat-config array. Existing files in this directory are never
overwritten by RepoAtlas.

An extension ESLint rule is a descriptor with \`ruleId\`, \`rule\`, and optional
\`files\`, \`severity\`, and \`options\`. A repository check is an object with
\`name\`, \`ruleId\`, and \`run(context)\`; use \`context.isExcepted(file)\` when
filtering its diagnostics.

Rule controls are configured in \`config.yaml\` under \`rules\`. An omitted
entry is enabled everywhere. Use \`enabled: false\` to disable a rule for the
whole repository, or \`exceptions\` to skip only matching paths for that rule.
Exception globs are relative to the repository root and use forward slashes;
they apply only to the rule that contains them. A boolean shorthand such as
\`RULE-ID: false\` is also accepted.

To remove RepoAtlas from this repository, remove this \`.repoatlas/\` directory
and run \`npm uninstall repoatlas --no-save\` from the directory where it was
installed. This does not remove a globally linked package.

\`\`\`yaml
rules:
  ARCH-007:
    enabled: true
    exceptions:
      - src/legacy/domain/**
\`\`\`
`,
  "config.yaml": `paths:
  # Paths are relative to the repository root, not to client/ or src/.
  source: src
  features: src/features
  packages: packages
  tests: test
  tsconfig: tsconfig.json

# Set features, packages, or tests to null when that optional directory does
# not exist in this repository.

alias: "@"

ignores:
  - "**/coverage/**"
  - "**/dist/**"
  - "**/node_modules/**"

typescript:
  manifest:
    - src/**/*.ts
    - src/**/*.tsx
    - packages/**/*.ts
    - packages/**/*.tsx
  defaultProjectFiles: []

typeLocality:
  ignoredPrefixes: []

tools:
  eslint:
    enabled: true
  typecheck:
    enabled: true
    project: tsconfig.json
  knip:
    enabled: true
    config: .repoatlas/knip.json
  output:
    format: text

# Every rule is enabled by default. Exception globs are relative to this
# repository root and apply only to their own rule.
rules: {}
# Example:
# rules:
#   "QUALITY-001":
#     severity: warning
#     options:
#       maxLines: 999
#     exceptions:
#       - src/legacy/**
`,
  "index.js": `import { defineRepoExtension } from "repoatlas/extension";

export default defineRepoExtension({
  name: "repository-custom-rules",
});
`,
  "tsconfig.json": `{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "noEmit": true
  }
}
`,
  "knip.json": `{
  "$schema": "https://unpkg.com/knip@6/schema.json",
  "rules": {
    "files": "warn",
    "exports": "warn",
    "types": "warn",
    "enumMembers": "warn",
    "duplicates": "warn",
    "dependencies": "warn",
    "devDependencies": "warn",
    "cycles": "warn",
    "unlisted": "error",
    "unresolved": "error"
  }
}
`,
};

function writeMissingFile(filePath, contents) {
  try {
    fs.writeFileSync(filePath, contents, { encoding: "utf8", flag: "wx" });
    return true;
  } catch (error) {
    if (error?.code === "EEXIST") return false;
    throw error;
  }
}

export function ensureCustomRulesScaffold(root = process.cwd()) {
  const repositoryRoot = resolveRepositoryRoot(root);
  const directory = path.resolve(repositoryRoot, CUSTOM_RULES_DIR);
  fs.mkdirSync(directory, { recursive: true });
  const created = [];
  for (const [name, contents] of Object.entries(SCAFFOLD_FILES)) {
    if (writeMissingFile(path.join(directory, name), contents)) created.push(name);
  }
  return {
    directory,
    configPath: path.join(directory, "config.yaml"),
    entryPath: path.join(directory, "index.js"),
    created,
  };
}

export async function loadWorkspaceCustomization(root = process.cwd()) {
  const repositoryRoot = resolveRepositoryRoot(root);
  const scaffold = ensureCustomRulesScaffold(root);
  const modified = fs.statSync(scaffold.entryPath).mtimeMs;
  const moduleUrl = pathToFileURL(scaffold.entryPath);
  moduleUrl.searchParams.set("repoatlas_mtime", String(modified));
  const loaded = await import(moduleUrl.href);
  const extension = loaded.default;
  if (!extension || typeof extension !== "object" || Array.isArray(extension)) {
    throw new TypeError(
      `${path.relative(repositoryRoot, scaffold.entryPath)} must default-export a RepoAtlas extension object.`,
    );
  }
  return { ...scaffold, extension };
}
