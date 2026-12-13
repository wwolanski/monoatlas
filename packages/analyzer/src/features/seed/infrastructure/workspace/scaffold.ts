import fs from "node:fs";
import path from "node:path";

import { CODEGRAPH_GITIGNORE_COMMENT, CODEGRAPH_GITIGNORE_PATH, missingCodeGraphPatterns } from "#src/features/architecture/primitives.js";
import { detectRepositoryLayout } from "#src/features/configuration/workspace.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import { readCodeGraphGitignore } from "#src/features/repository/observations.js";
import { discoverPackageSourceEntrypoints } from "#src/features/repository/typescript.js";
import { GENERATED_NOOP_EXTENSION_SOURCE } from "#src/features/rules/validation.js";
import { REPOSITORY_AGENT_GUIDE } from "#src/features/seed/infrastructure/generation/agent-guide.js";
import { createScaffoldConfig, createScaffoldEslintTsconfig, createScaffoldTsconfig, isLegacyScaffoldTsconfig } from "#src/features/seed/infrastructure/generation/discovered-tooling.js";
import { createScaffoldState, isObject, SYNC_STATE_FILE } from "#src/features/seed/infrastructure/workspace/scaffold-state.js";

type Layout = ReturnType<typeof detectRepositoryLayout> & {
  packagePolicy?: NonNullable<Parameters<typeof discoverPackageSourceEntrypoints>[1]>["packagePolicy"];
  excludedKnipWorkspaces?: readonly string[];
};

export const CUSTOM_RULES_DIR = ".monoatlas";

const SCAFFOLD_FILES = {
  "AGENTS.md": REPOSITORY_AGENT_GUIDE,
  "README.md": `# Repository-specific MonoAtlas rules

This directory belongs to this repository. It is never part of the shared
\`monoatlas\` package.

\`matlas check\` runs the enabled repository checks. Other commands are
listed in the [CLI reference](AGENTS.md).

Connect the shared package:

\`\`\`bash
npm install --save-dev @monoatlas/cli
\`\`\`
In a pnpm workspace, use \`pnpm add -Dw @monoatlas/cli\` at the workspace root.
Run it in the package whose node_modules/.bin will provide the command; in
a monorepo that can be client/. The generated index.js is dependency-free,
so the default checks work from the Git root without a root package link.
matlas lint injects the bundled flat config, so the consumer does not
need a root eslint.config.js. Configure ownership in the top-level workspaces,
applications, packages and unmanaged maps. Tool inputs live under \`tooling\`;
use extendConfig below only for repository-owned additions.

- Keep one rule or repository check per file.
- Export the composed extension as the default export from \`index.js\`.
- Use \`defineRepoExtension\` and \`defineMessage\` from
  \`@monoatlas/analyzer/extension\`.
- Give every executable rule/check a matching \`defineMessage\` entry in the
  extension registry so \`matlas rules\` can discover its requirement.
  Each public ID describes one stable requirement, its reason and repair.
  Its executor integration and name must match the descriptor: ESLint rules
  use \`custom-eslint-rule\` / \`monoatlas-custom/<name>\`; repository checks
  use \`repository-check\` / the check name.
- Put repository-root-relative tool paths and TypeScript scope under \`tooling\`.
- Run \`matlas sync --dry-run\` to preview changes to tooling metadata after
  adding TypeScript projects or package workspaces, then \`matlas sync\` to
  apply them. Keep \`sync-state.json\` versioned: it records detected defaults
  so synchronization preserves manual edits and can remove stale generated
  entries. Sync leaves owner assignments, architecture, rule policies, provider
  switches, custom extensions and package scripts intact.
- \`tooling.paths.source\` is the production-code directory; features, packages,
  and tests are optional tool scopes, not directories required by MonoAtlas.
- Set optional entries under \`tooling.paths\` to \`null\` when a scope does not exist.
- Configure multiple dedicated test conventions under \`tooling.testing.roots\`.
  \`ownership: mirrored\` maps the first child directory to a real feature;
  \`ownership: external\` keeps tests on public APIs. Colocated test/spec files
  are recognized automatically, and external patterns override ownership.
- MonoAtlas adopts existing frontend \`tsconfig*.json\` files. The primary
  project is \`tooling.paths.tsconfig\`; \`tooling.typescript.projects\` records detected
  contexts and \`tooling.tools.typecheck.projects\` lists every frontend context checked
  by MonoAtlas. Typed ESLint uses one generated \`tsconfig.eslint.json\` to keep
  memory bounded instead of loading every overlapping project.
  Keeping those files is intentional because build tools, editors and test
  runners use their distinct options and scopes.
- If no frontend TypeScript project exists, init creates the portable fallback
  \`.monoatlas/tsconfig.json\` and leaves typechecking disabled.
- Package workspaces are discovered from root npm or pnpm workspace patterns. Knip
  receives a project scope for each package and entry files from declared
  exports when their source can be resolved. This keeps files visible to
  unused-file checks without treating every source file as an entrypoint.
- Package policy belongs to each package owner. Choose a layered policy when
  its directory structure represents those dependency boundaries.
- In a workspace, \`tooling.tools.knip.project: auto\` lets Knip load each workspace's
  own \`tsconfig.json\`. An explicit project path is passed through when Knip
  should use one project; \`null\` disables TypeScript project loading.
- Declare packages imported only by custom rules in this repository's
  \`package.json\`.
- The fallback .monoatlas/tsconfig.json starts with a portable baseline:
  ES2022, strict, ESNext/Bundler, JSX support, noEmit, and skipLibCheck.
  Optional repository-specific settings are left commented in that file.
- In a monorepo workspace, Knip runs from the repository root. Workspaces assigned
  as unmanaged remain outside owner analysis until their role is reviewed.

The generated index.js is a dependency-free no-op extension, so a fresh
installation works even when MonoAtlas is installed in a nested workspace.
The local package.json marks .monoatlas JavaScript files as ES modules without
requiring the consumer repository to change its own package type.
When adding custom rules, import defineRepoExtension from @monoatlas/analyzer/extension
and export the composed extension. An extension can provide registry, rules,
checks, and
\`extendConfig({ config, context, registry })\` callback. The callback must
return the final flat-config array. Init preserves user-edited files; only
exact legacy generated defaults may be upgraded. Sync reconciles detected
structure with existing configuration while preserving custom settings.

An extension ESLint rule is a descriptor with \`ruleId\`, \`rule\`, and optional
\`files\`, \`severity\`, and \`options\`. A repository check is an object with
\`name\`, \`ruleId\`, and \`run(context)\`; use \`context.isExcepted(file)\` when
filtering its diagnostics.

Repository rule controls are configured in \`config.yaml\` under \`tooling.rules\`. An omitted
entry leaves its control enabled within the rule's applicable scope and
provider configuration. Use \`enabled: false\` to disable a rule for the
whole repository, or \`exceptions\` to skip only matching paths for that rule.
Exception globs are relative to the repository root and use forward slashes;
they apply only to the rule that contains them. A boolean shorthand such as
\`RULE-ID: false\` is also accepted.

To remove MonoAtlas from this repository, remove this \`.monoatlas/\` directory
and run \`npm uninstall matlas --no-save\` from the directory where it was
installed. This does not remove a globally linked package.

\`\`\`yaml
tooling:
  rules:
    BOUNDARY-007:
      enabled: true
      exceptions:
        - src/legacy/domain/**
\`\`\`
`,
  "index.js": GENERATED_NOOP_EXTENSION_SOURCE,
  "package.json": `{
  "private": true,
  "type": "module"
}
`,
};

const LEGACY_DEFAULT_INDEX = [
  'import { defineRepoExtension } from "@monoatlas/analyzer/extension";',
  "",
  "export default defineRepoExtension({",
  '  name: "repository-custom-rules",',
  "});",
  "",
].join("\n");

export function getScaffoldFiles(
  repositoryRoot: string,
  layout: Layout = detectRepositoryLayout(repositoryRoot),
): Record<string, string> {
  const scaffoldLayout = { ...layout };
  const files: Record<string, string> = {
    ...SCAFFOLD_FILES,
    "config.yaml": createScaffoldConfig(scaffoldLayout, repositoryRoot),
    "knip.json": createScaffoldKnipConfig(scaffoldLayout, repositoryRoot),
  };
  if (scaffoldLayout.usesFallbackTsconfig) {
    files["tsconfig.json"] = createScaffoldTsconfig(scaffoldLayout);
  } else {
    files["tsconfig.eslint.json"] = createScaffoldEslintTsconfig(scaffoldLayout);
  }
  return files;
}

const KNIP_SOURCE_EXTENSIONS = "{js,mjs,cjs,jsx,ts,tsx,mts,cts}";
const KNIP_SOURCE_DIRECTORY_NAMES = [
  "src",
  "app",
  "lib",
  "source",
  "scripts",
  "bin",
  "test",
  "tests",
  "e2e",
  "integration",
];

function readPackageManifest(root: string, directory: string): unknown {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(root, directory, "package.json"), "utf8"),
    );
  } catch {
    return null;
  }
}

function sourceProjectPatterns(root: string, directory: string) {
  const project = [];
  for (const child of KNIP_SOURCE_DIRECTORY_NAMES) {
    const relative = path.posix.join(directory, child);
    const absolute = path.join(root, relative);
    try {
      if (fs.statSync(absolute).isDirectory()) {
        project.push(`${child}/**/*.${KNIP_SOURCE_EXTENSIONS}`);
      }
    } catch {
      // A missing source or test folder simply contributes no project glob.
    }
  }
  if (project.length === 0) project.push(`*.${KNIP_SOURCE_EXTENSIONS}`);
  return project;
}

function sourceEntrypointPatterns(root: string, directory: string, layout: Layout) {
  const packageRoot = path.join(root, directory);
  const packageEntrypoints = discoverPackageSourceEntrypoints(packageRoot, {
    repositoryRoot: root,
    packagePolicy: layout.packagePolicy,
  });
  const entry = packageEntrypoints.map((file) =>
    path.relative(packageRoot, file).replaceAll(path.sep, "/"),
  );

  // HTML module scripts are explicit browser entrypoints (for example a
  // Vite app's /src/main.tsx). This is narrower than treating all app source
  // files as entrypoints and works when the app package has no exports map.
  if (directory === layout.frontendRoot) {
    try {
      const html = fs.readFileSync(path.join(packageRoot, "index.html"), "utf8");
      for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
        const attributes = match[1] ?? "";
        const source = attributes.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!source || /^(?:[a-z]+:|\/\/)/i.test(source)) continue;
        const cleanSource = source.split(/[?#]/, 1)[0].replace(/^\//, "");
        const absolute = path.resolve(packageRoot, cleanSource);
        const relative = path.relative(packageRoot, absolute);
        if (
          relative.startsWith("..") ||
          path.isAbsolute(relative) ||
          !fs.existsSync(absolute)
        ) {
          continue;
        }
        entry.push(relative.replaceAll(path.sep, "/"));
      }
    } catch {
      // Apps without index.html can still use manifest or conventional entries.
    }
  }

  return [...new Set(entry)];
}

function createScaffoldKnipConfig(layout: Layout, root: string) {
  const workspaceConfigs: Record<string, { entry?: string[]; project: string[] }> = {};
  for (const directory of layout.workspaceDirectories ?? []) {
    if ((layout.unmanagedScopes ?? []).includes(directory) || layout.excludedKnipWorkspaces?.includes(directory)) continue;
    const manifest = readPackageManifest(root, directory);
    if (!manifest) continue;
    const entry = sourceEntrypointPatterns(root, directory, layout);
    workspaceConfigs[directory] = {
      ...(entry.length ? { entry } : {}),
      project: sourceProjectPatterns(root, directory),
    };
  }
  return `${JSON.stringify(
    {
      $schema: "https://unpkg.com/knip@6/schema.json",
      ignoreFiles: [".monoatlas/**"],
      ...(Object.keys(workspaceConfigs).length
        ? { workspaces: workspaceConfigs }
        : {}),
      ...((layout.unmanagedScopes ?? []).length
        ? { ignoreWorkspaces: layout.unmanagedScopes }
        : {}),
      rules: {
        files: "warn",
        exports: "warn",
        types: "warn",
        enumMembers: "warn",
        duplicates: "warn",
        dependencies: "warn",
        devDependencies: "warn",
        cycles: "warn",
        unlisted: "error",
        unresolved: "error",
      },
    },
    null,
    2,
  )}\n`;
}

function installFrontendCheckScript(repositoryRoot: string, layout: Layout) {
  const packageDirectory = layout.frontendRoot ?? ".";
  const manifestPath = path.join(repositoryRoot, packageDirectory, "package.json");
  if (!fs.existsSync(manifestPath)) return null;
  let manifest: unknown;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    return null;
  }
  if (!isObject(manifest)) return null;
  manifest.scripts ??= {};
  if (!isObject(manifest.scripts)) return null;
  if (Object.hasOwn(manifest.scripts, "check")) return null;
  manifest.scripts.check = "matlas check";
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return path.relative(repositoryRoot, manifestPath).replaceAll(path.sep, "/");
}

function writeMissingFile(filePath: string, contents: string) {
  try {
    fs.writeFileSync(filePath, contents, { encoding: "utf8", flag: "wx" });
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return false;
    throw error;
  }
}

function ensureCodeGraphGitignore(repositoryRoot: string) {
  const filePath = path.join(repositoryRoot, CODEGRAPH_GITIGNORE_PATH);
  const contents = readCodeGraphGitignore(repositoryRoot);
  const missing = missingCodeGraphPatterns(contents);
  if (missing.length === 0) return false;

  const newline = contents?.includes("\r\n") ? "\r\n" : "\n";
  const hasComment = contents?.split(/\r?\n/).includes(CODEGRAPH_GITIGNORE_COMMENT) ?? false;
  const prefix = contents ? (contents.endsWith("\n") ? newline : `${newline}${newline}`) : "";
  const additions = [
    ...(hasComment ? [] : [CODEGRAPH_GITIGNORE_COMMENT]),
    ...missing.map(({ pattern }) => pattern),
  ];
  const flags = fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const descriptor = fs.openSync(filePath, flags);
  try {
    fs.appendFileSync(descriptor, `${prefix}${additions.join(newline)}${newline}`, "utf8");
  } finally {
    fs.closeSync(descriptor);
  }
  return true;
}

export function ensureCustomRulesScaffold(
  root = process.cwd(),
  { installScripts = false } = {},
): { directory: string; configPath: string; entryPath: string; created: string[]; updated: string[]; packageScripts: string[]; layout: Layout; } {
  const repositoryRoot = resolveRepositoryRoot(root);
  const directory = path.resolve(repositoryRoot, CUSTOM_RULES_DIR);
  const layout: Layout = detectRepositoryLayout(repositoryRoot);
  fs.mkdirSync(directory, { recursive: true });
  const created: string[] = [];
  const updated: string[] = [];
  const files = getScaffoldFiles(repositoryRoot, layout);
  for (const [name, contents] of Object.entries(files)) {
    const filePath = path.join(directory, name);
    if (writeMissingFile(filePath, contents)) {
      created.push(name);
      continue;
    }
    if (!['index.js', 'tsconfig.json'].includes(name)) continue;
    const existing = fs.readFileSync(filePath, "utf8");
    const isLegacyDefault =
      (name === "index.js" && existing.trim() === LEGACY_DEFAULT_INDEX.trim()) ||
      (name === "tsconfig.json" && isLegacyScaffoldTsconfig(existing, layout));
    if (isLegacyDefault) {
      fs.writeFileSync(filePath, contents, "utf8");
      updated.push(name);
    }
  }
  if (created.includes("config.yaml")) {
    const state = `${JSON.stringify(createScaffoldState(files), null, 2)}\n`;
    if (writeMissingFile(path.join(directory, SYNC_STATE_FILE), state)) {
      created.push(SYNC_STATE_FILE);
    }
  }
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
