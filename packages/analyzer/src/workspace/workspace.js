import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { discoverPackageSourceEntrypoints } from "#src/repository/module-public-api.js";
import { defineRepoExtension } from "#src/extension/index.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { createScaffoldState, SYNC_STATE_FILE } from "#src/workspace/scaffold-state.js";
import {
  createScaffoldConfig,
  createScaffoldEslintTsconfig,
  createScaffoldTsconfig,
  detectRepositoryLayout,
  isLegacyScaffoldTsconfig,
} from "#src/workspace/repository-layout.js";

export const CUSTOM_RULES_DIR = ".repoatlas";

const SCAFFOLD_FILES = {
  "README.md": `# Repository-specific RepoAtlas rules

This directory belongs to this repository. It is never part of the shared
\`repoatlas\` package.

Connect the shared package:

\`\`\`bash
npm install --save-dev @repoatlas/cli
\`\`\`
Run it in the package whose node_modules/.bin will provide the command; in
a monorepo that can be client/. The generated index.js is dependency-free,
so the default checks work from the Git root without a root package link.
repoatlas lint injects the bundled flat config, so the consumer does not
need a root eslint.config.js. Configure shared paths and policies in
config.yaml; use extendConfig below only for repository-owned additions.

- Keep one rule or repository check per file.
- Export the composed extension as the default export from \`index.js\`.
- Use \`defineRepoExtension\` and \`defineMessage\` from
  \`@repoatlas/analyzer/extension\`.
- Give every executable rule/check a matching \`defineMessage\` entry in the
  extension registry so \`repoatlas inspect-rule <ID>\` can expose its API.
- Put repository-root-relative paths and TypeScript scope in \`config.yaml\`.
- Run \`repoatlas sync --dry-run\` to preview changes after adding packages or
  TypeScript projects, then \`repoatlas sync\` to apply them. Keep
  \`sync-state.json\` versioned: it records detected defaults so synchronization
  preserves manual edits and can remove stale generated entries. Sync leaves
  rule policies, provider switches, custom extensions and package scripts intact.
- \`paths.source\` is the production-code directory; \`features\`,
  \`packages\`, and \`tests\` are optional scopes, not directories required by
  RepoAtlas.
- Set \`features\`, \`packages\`, or \`tests\` to \`null\` when that optional
  directory does not exist.
- Configure multiple dedicated test conventions under \`testing.roots\`.
  \`ownership: mirrored\` maps the first child directory to a real feature;
  \`ownership: external\` keeps tests on public APIs. Colocated test/spec files
  are recognized automatically, and external patterns override ownership.
- RepoAtlas adopts existing frontend \`tsconfig*.json\` files. The primary
  project is \`paths.tsconfig\`; \`typescript.projects\` records detected
  contexts and \`tools.typecheck.projects\` lists every frontend context checked
  by RepoAtlas. Typed ESLint uses one generated \`tsconfig.eslint.json\` to keep
  memory bounded instead of loading every overlapping project.
  Keeping those files is intentional because build tools, editors and test
  runners use their distinct options and scopes.
- If no frontend TypeScript project exists, init creates the portable fallback
  \`.repoatlas/tsconfig.json\` and leaves typechecking disabled.
- Package workspaces are discovered from root npm workspace patterns. Knip
  receives a project scope for each package and entry files from declared
  exports when their source can be resolved. This keeps files visible to
  unused-file checks without treating every source file as an entrypoint.
- Package policy defaults to the \`flat\` layout. Choose
  \`packagePolicy.defaultLayout: layered\` or configure a package's layers when
  its directory structure represents those dependency boundaries.
- In npm workspaces, \`tools.knip.project: auto\` lets Knip load each workspace's
  own \`tsconfig.json\`. An explicit project path is passed through when Knip
  should use one project; \`null\` disables TypeScript project loading.
- Declare packages imported only by custom rules in this repository's
  \`package.json\`.
- The fallback .repoatlas/tsconfig.json starts with a portable baseline:
  ES2022, strict, ESNext/Bundler, JSX support, noEmit, and skipLibCheck.
  Optional repository-specific settings are left commented in that file.
- In an npm workspace, Knip runs from the repository root and init excludes
  detected server/backend scopes from the current frontend-only analysis. For
  a non-workspace nested frontend, tools.knip.directory selects that package.

The generated index.js is a dependency-free no-op extension, so a fresh
installation works even when RepoAtlas is installed in a nested workspace.
The local package.json marks .repoatlas JavaScript files as ES modules without
requiring the consumer repository to change its own package type.
When adding custom rules, import defineRepoExtension from @repoatlas/analyzer/extension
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
  "index.js": `// This default extension intentionally has no RepoAtlas import. It lets
// repoatlas init and repoatlas check work from a monorepo root even when
// the CLI package is installed in a nested workspace such as client/.
export default {
  name: "repository-custom-rules",
  rules: {},
  checks: [],
};

`,
  "package.json": `{
  "private": true,
  "type": "module"
}
`,
};

const LEGACY_DEFAULT_INDEX = [
  'import { defineRepoExtension } from "@repoatlas/analyzer/extension";',
  "",
  "export default defineRepoExtension({",
  '  name: "repository-custom-rules",',
  "});",
  "",
].join("\n");

export function getScaffoldFiles(
  repositoryRoot,
  layout = detectRepositoryLayout(repositoryRoot),
) {
  const files = {
    ...SCAFFOLD_FILES,
    "config.yaml": createScaffoldConfig(layout),
    "knip.json": createScaffoldKnipConfig(layout, repositoryRoot),
  };
  if (layout.usesFallbackTsconfig) {
    files["tsconfig.json"] = createScaffoldTsconfig(layout);
  } else {
    files["tsconfig.eslint.json"] = createScaffoldEslintTsconfig(layout);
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

function readPackageManifest(root, directory) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(root, directory, "package.json"), "utf8"),
    );
  } catch {
    return null;
  }
}

function sourceProjectPatterns(root, directory) {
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

function sourceEntrypointPatterns(root, directory, layout) {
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

function createScaffoldKnipConfig(layout, root) {
  const workspaceConfigs = {};
  for (const directory of layout.workspaceDirectories ?? []) {
    if ((layout.unmanagedScopes ?? []).includes(directory)) continue;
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
      ignoreFiles: [".repoatlas/**"],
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

function installFrontendCheckScript(repositoryRoot, layout) {
  const packageDirectory = layout.frontendRoot ?? ".";
  const manifestPath = path.join(repositoryRoot, packageDirectory, "package.json");
  if (!fs.existsSync(manifestPath)) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    return null;
  }
  manifest.scripts ??= {};
  if (Object.hasOwn(manifest.scripts, "check")) return null;
  manifest.scripts.check = "repoatlas check";
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return path.relative(repositoryRoot, manifestPath).replaceAll(path.sep, "/");
}

function writeMissingFile(filePath, contents) {
  try {
    fs.writeFileSync(filePath, contents, { encoding: "utf8", flag: "wx" });
    return true;
  } catch (error) {
    if (error?.code === "EEXIST") return false;
    throw error;
  }
}

export function ensureCustomRulesScaffold(
  root = process.cwd(),
  { installScripts = false } = {},
) {
  const repositoryRoot = resolveRepositoryRoot(root);
  const directory = path.resolve(repositoryRoot, CUSTOM_RULES_DIR);
  const layout = detectRepositoryLayout(repositoryRoot);
  fs.mkdirSync(directory, { recursive: true });
  const created = [];
  const updated = [];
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

export async function loadWorkspaceCustomization(root = process.cwd()) {
  const repositoryRoot = resolveRepositoryRoot(root);
  const directory = path.join(repositoryRoot, CUSTOM_RULES_DIR);
  const scaffold = {
    directory,
    configPath: path.join(directory, "config.yaml"),
    entryPath: path.join(directory, "index.js"),
  };
  if (!fs.existsSync(scaffold.entryPath)) {
    return { ...scaffold, extension: defineRepoExtension({ name: "repository-custom-rules" }) };
  }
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
  return { ...scaffold, extension: defineRepoExtension(extension) };
}
