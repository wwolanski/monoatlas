import { materializeRepositoryConfig } from "#src/domain/architecture/repository-configuration.js";
import { parseDocument } from "yaml";
import path from "node:path";
import ts from "typescript";

const REPOATLAS_TSCONFIG = ".repoatlas/tsconfig.json";
const REPOATLAS_ESLINT_TSCONFIG = ".repoatlas/tsconfig.eslint.json";

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function manifestPatterns(layout) {
  return unique([
    layout.source,
    layout.features,
    layout.packages,
    layout.tests,
    ...(layout.testRoots ?? []).map((root) => root.path),
  ])
    .flatMap((scope) => {
      const relativeScope = scope === "." ? "" : `${scope}/`;
      return [
        `${relativeScope}**/*.ts`,
        `${relativeScope}**/*.tsx`,
        `${relativeScope}**/*.mts`,
        `${relativeScope}**/*.cts`,
      ];
    });
}

function tsconfigPatterns(layout) {
  return unique([
    layout.source,
    layout.features,
    layout.packages,
    layout.tests,
    ...(layout.testRoots ?? []).map((root) => root.path),
  ])
    .flatMap((scope) => {
      const relativeScope = scope === "." ? "" : `${scope}/`;
      return [
        `../${relativeScope}**/*.ts`,
        `../${relativeScope}**/*.tsx`,
        `../${relativeScope}**/*.mts`,
        `../${relativeScope}**/*.cts`,
      ];
    });
}

function yamlString(value) {
  return JSON.stringify(value);
}

export function createScaffoldTsconfig(layout) {
  const typeRoots = layout.typeRoots ?? [];
  const types = layout.types ?? [];
  const typeRootsOption = typeRoots.length
    ? `    "typeRoots": ${JSON.stringify(typeRoots)},\n`
    : "";
  const typesOption = `    "types": ${JSON.stringify(types)},\n`;
  const include = tsconfigPatterns(layout);
  const formatArray = (values) =>
    values.length === 0
      ? "[]"
      : `[\n${values.map((value) => `    ${JSON.stringify(value)}`).join(",\n")}\n  ]`;

  return `{
  "$schema": "https://json.schemastore.org/tsconfig",
  "compilerOptions": {
    // This project is intentionally standalone. These are RepoAtlas's
    // portable baseline settings, not settings imported from a consumer
    // repository's tsconfig.json.
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "jsx": "react-jsx",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "noEmit": true,
    "skipLibCheck": true,
    // RepoAtlas detects ambient type packages declared by the source package
    // and entries from its compilerOptions.types when they are available.
${typesOption}${typeRootsOption}    "paths": { "@/*": [${JSON.stringify(`../${layout.source === "." ? "" : `${layout.source}/`}*`)}] },
    // Optional repository-specific settings can be enabled
    // below when the project needs them. Keep them here rather than extending
    // the consumer repository's tsconfig.json.
    // "types": ["node", "vite/client"],
    // "esModuleInterop": true,
    // "allowSyntheticDefaultImports": true,
    // "resolveJsonModule": true,
    // "isolatedModules": true
  },
  "include": ${formatArray(include)},
  "exclude": [
    "../node_modules/**",
    "../.repoatlas/**"
  ]
}
`;
}

export function createScaffoldEslintTsconfig(layout) {
  const primaryTsconfig = layout.primaryTsconfig ?? REPOATLAS_TSCONFIG;
  const extendsPath = path.posix.relative(
    path.posix.dirname(REPOATLAS_ESLINT_TSCONFIG),
    primaryTsconfig,
  );
  const include = unique([
    ...manifestPatterns(layout),
    ...(layout.typescriptManifest ?? []),
  ]).map((pattern) => `../${pattern}`);

  return `${JSON.stringify(
    {
      $schema: "https://json.schemastore.org/tsconfig",
      extends: extendsPath.startsWith(".") ? extendsPath : `./${extendsPath}`,
      compilerOptions: { noEmit: true },
      include,
      exclude: ["../**/node_modules/**", "../**/dist/**", "../.repoatlas/**"],
    },
    null,
    2,
  )}\n`;
}

export function isLegacyScaffoldTsconfig(contents, layout) {
  const parsedResult = ts.parseConfigFileTextToJson(REPOATLAS_TSCONFIG, contents);
  if (parsedResult.error) return false;
  const parsed = parsedResult.config;
  const include = tsconfigPatterns(layout);
  const packagePrefix = layout.packages
    ? `../${layout.packages === "." ? "" : `${layout.packages}/`}`
    : null;
  const previousInclude = include.filter((pattern) =>
    !/\.[cm]ts$/.test(pattern) ||
    (packagePrefix !== null && pattern.startsWith(packagePrefix)));
  // Recognize the exact former generated scope, while preserving custom lists.
  if (JSON.stringify(parsed.include) === JSON.stringify(previousInclude)) {
    parsed.include = include;
  }

  const expectedLegacy = {
    $schema: "https://json.schemastore.org/tsconfig",
    compilerOptions: {
      noEmit: true,
      skipLibCheck: true,
    },
    include,
    exclude: ["../node_modules/**", "../.repoatlas/**"],
  };
  if (JSON.stringify(parsed) === JSON.stringify(expectedLegacy)) return true;

  const { typeRoots, ...compilerOptions } = parsed.compilerOptions ?? {};
  const previousPortableDefault = {
    $schema: "https://json.schemastore.org/tsconfig",
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: true,
      jsx: "preserve",
      noEmit: true,
      skipLibCheck: true,
    },
    include,
    exclude: ["../node_modules/**", "../.repoatlas/**"],
  };
  const withoutTypeRoots = { ...parsed, compilerOptions };
  const hasOnlyGeneratedTypeRoots =
    typeRoots === undefined ||
    (Array.isArray(typeRoots) &&
      typeRoots.every((entry) => (layout.typeRoots ?? []).includes(entry)));
  return (
    hasOnlyGeneratedTypeRoots &&
    JSON.stringify(withoutTypeRoots) === JSON.stringify(previousPortableDefault)
  );
}

export function createScaffoldConfig(layout) {
  const manifest = unique([
    ...manifestPatterns(layout),
    ...(layout.typescriptManifest ?? []),
  ]);
  const manifestYaml = manifest.length
    ? manifest.map((pattern) => `    - ${yamlString(pattern)}`).join("\n")
    : "    []";
  const knipDirectoryYaml = layout.knipDirectory
    ? `    directory: ${layout.knipDirectory}`
    : "    # directory: client  # set only for a monorepo package; leave commented at the root";
  const testRoots = layout.testRoots ?? [];
  const typescriptProjects = layout.typescriptProjects ?? [];
  const primaryTsconfig = layout.primaryTsconfig ?? REPOATLAS_TSCONFIG;
  const projectsYaml = typescriptProjects.length
    ? typescriptProjects.map((project) => `    - ${yamlString(project)}`).join("\n")
    : `    - ${REPOATLAS_TSCONFIG}`;
  const typecheckProjectsYaml = typescriptProjects.length
    ? `    projects:\n${typescriptProjects
        .map((project) => `      - ${yamlString(project)}`)
        .join("\n")}`
    : "    # projects defaults to paths.tsconfig";
  const typecheckEnabled = !layout.usesFallbackTsconfig;
  const lintProject = layout.usesFallbackTsconfig
    ? REPOATLAS_TSCONFIG
    : REPOATLAS_ESLINT_TSCONFIG;
  const eslintMemoryLimit =
    typescriptProjects.length > 1 || layout.packages ? 4096 : 1536;
  const unmanagedScopes = layout.unmanagedScopes ?? [];
  const unmanagedIgnores = unmanagedScopes
    .map((scope) => `  - ${yamlString(`${scope}/**`)}`)
    .join("\n");
  const testRootsYaml = testRoots.length
    ? testRoots
        .map(
          (root) =>
            `    - path: ${yamlString(root.path)}\n      ownership: ${root.ownership}`,
        )
        .join("\n")
    : "    []";

  const source = `# RepoAtlas configuration. All paths below are relative to the repository root.
# RepoAtlas detects these scopes during init, but you can adjust them when the
# repository uses a different layout. Use null for an optional scope that does
# not exist. A test scope means a dedicated test directory; colocated tests do
# not require one.
paths:
  source: ${layout.source}
  features: ${layout.features ?? "null"}
  packages: ${layout.packages ?? "null"}
  tests: ${layout.tests ?? "null"}

  # Primary production project used by type-locality. Existing frontend
  # projects are preferred; .repoatlas/tsconfig.json is the fallback.
  tsconfig: ${primaryTsconfig}

alias: "@"

# Test files colocated with a feature are owned by that feature automatically.
# In a mirrored root, the first child directory is matched to a feature name;
# unmatched and external-root tests consume production modules through public APIs.
testing:
  roots:
${testRootsYaml}

ignores:
  - "**/coverage/**"
  - "**/dist/**"
  - "**/node_modules/**"
  - "tmp/**"
${unmanagedIgnores ? `${unmanagedIgnores}\n` : ""}

typescript:
  # Typed ESLint uses one generated project to avoid loading many overlapping
  # TypeScript programs. The detected projects remain listed as source metadata.
  lintProject: ${lintProject}
  projects:
${projectsYaml}
  manifest:
${manifestYaml}

typeLocality:
  ignoredPrefixes: []

# Package manifests define public APIs. Opt into DDD layer checks per package;
# directory names alone do not prove the intended dependency direction.
packagePolicy:
  enabled: true
  defaultLayout: flat
  typeLocality: false
  packages: {}

tools:
  eslint:
    enabled: true
    maxOldSpaceSizeMb: ${eslintMemoryLimit}
  typecheck:
    # Existing frontend and package TS projects are checked by RepoAtlas.
    enabled: ${typecheckEnabled}
${typecheckProjectsYaml}
  knip:
    enabled: true
    config: .repoatlas/knip.json
${knipDirectoryYaml}
    # Knip uses the primary frontend project explicitly.
    project: ${primaryTsconfig}
  output:
    format: text

# Every rule is enabled by default. Exceptions are relative to the repository
# root and apply only to their own rule.
rules:
  QUALITY-001:
    severity: warning
    options:
      maxLines: 999
    exceptions: []
`;
  const document = parseDocument(source);
  const complete = materializeRepositoryConfig(document.toJS());
  const fill = (value, keys = []) => {
    for (const [key, item] of Object.entries(value)) {
      const target = [...keys, key];
      if (!document.hasIn(target)) document.setIn(target, item);
      else if (item && typeof item === "object" && !Array.isArray(item)) fill(item, target);
    }
  };
  fill(complete);
  return document.toString();
}
