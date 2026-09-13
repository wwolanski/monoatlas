import fs from "node:fs";
import path from "node:path";

const REPOATLAS_TSCONFIG = ".repoatlas/tsconfig.json";

const SOURCE_CANDIDATES = ["src", "app", "lib", "source", "client/src"];
const TEST_CANDIDATES = ["test", "tests", "__tests__"];

function isDirectory(root, relativePath) {
  try {
    return fs.statSync(path.join(root, relativePath)).isDirectory();
  } catch {
    return false;
  }
}

function firstDirectory(root, candidates) {
  return candidates.find((candidate) => isDirectory(root, candidate)) ?? null;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function manifestPatterns(layout) {
  return unique([layout.source, layout.features, layout.packages, layout.tests])
    .flatMap((scope) => {
      const relativeScope = scope === "." ? "" : `${scope}/`;
      return [
        `${relativeScope}**/*.ts`,
        `${relativeScope}**/*.tsx`,
      ];
    });
}

function tsconfigPatterns(layout) {
  return unique([layout.source, layout.features, layout.packages, layout.tests])
    .flatMap((scope) => {
      const relativeScope = scope === "." ? "" : `${scope}/`;
      return [
        `../${relativeScope}**/*.ts`,
        `../${relativeScope}**/*.tsx`,
      ];
    });
}

function yamlString(value) {
  return JSON.stringify(value);
}

export function detectRepositoryLayout(root) {
  const source = firstDirectory(root, SOURCE_CANDIDATES) ?? ".";
  const features = firstDirectory(
    root,
    unique([
      source === "." ? "features" : `${source}/features`,
      "features",
    ]),
  );
  const packages = firstDirectory(root, ["packages"]);
  const tests = firstDirectory(root, TEST_CANDIDATES);

  return { source, features, packages, tests };
}

export function createScaffoldTsconfig(layout) {
  return `${JSON.stringify(
    {
      $schema: "https://json.schemastore.org/tsconfig",
      compilerOptions: {
        noEmit: true,
        skipLibCheck: true,
      },
      include: tsconfigPatterns(layout),
      exclude: ["../node_modules/**", "../.repoatlas/**"],
    },
    null,
    2,
  )}\n`;
}

export function createScaffoldConfig(layout) {
  const manifest = manifestPatterns(layout);
  const manifestYaml = manifest.length
    ? manifest.map((pattern) => `    - ${yamlString(pattern)}`).join("\n")
    : "    []";

  return `# RepoAtlas configuration. All paths below are relative to the repository root.
# RepoAtlas detects these scopes during init, but you can adjust them when the
# repository uses a different layout. Use null for an optional scope that does
# not exist. A test scope means a dedicated test directory; colocated tests do
# not require one.
paths:
  source: ${layout.source}
  features: ${layout.features ?? "null"}
  packages: ${layout.packages ?? "null"}
  tests: ${layout.tests ?? "null"}

  # This is RepoAtlas's own TypeScript project, generated in .repoatlas/.
  # It is independent from any tsconfig.json in the repository root.
  tsconfig: ${REPOATLAS_TSCONFIG}

alias: "@"

ignores:
  - "**/coverage/**"
  - "**/dist/**"
  - "**/node_modules/**"

typescript:
  # These globs are relative to the repository root and describe files that
  # RepoAtlas may lint with typed ESLint. They do not use the repository's own
  # tsconfig.json unless you explicitly change paths.tsconfig.
  manifest:
${manifestYaml}

typeLocality:
  ignoredPrefixes: []

tools:
  eslint:
    enabled: true
  typecheck:
    # Set this to true to run tsc against .repoatlas/tsconfig.json.
    enabled: false
    # project defaults to paths.tsconfig; set it only for a separate project.
  knip:
    enabled: true
    config: .repoatlas/knip.json
    # project also defaults to paths.tsconfig, so Knip never discovers a root
    # tsconfig.json by accident.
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
}
