export function printHelp(write) {
  write(`RepoAtlas repository quality orchestration

Usage:
  repoatlas [check]             Run enabled lint, repository, typecheck and Knip layers
  repoatlas lint [eslint args]  Run ESLint
  repoatlas repo                Run native and repository-defined checks
  repoatlas typecheck           Run TypeScript with noEmit
  repoatlas dead-code           Run Knip project analysis
  repoatlas rules               Print rule IDs and summaries as JSON
  repoatlas inspect-rule <ID>   Print a rule's configuration API (example: 'repoatlas inspect-rule ARCH-020')
  repoatlas inspect <path>      Inspect a repository path's architectural intent and existence (JSON by default)
  repoatlas options <path>      Inspect available choices and declared control coverage for that path
  repoatlas init                Detect the frontend and create missing .repoatlas files
  repoatlas sync                Refresh detected scopes, TS projects and Knip workspaces
  repoatlas seed                Create a feature-layered frontend foundation in the current directory
  repoatlas reference           Show the configured reference structure (defaults when no profile is selected)
  repoatlas decisions           Discover supported architectural decisions and optional extensions

Options:
  --format text|json            Output format for diagnostics or inspection
  --no-install-scripts          Do not add a missing package.json "check" script during init
  --dry-run                     Preview sync or seed changes without writing any files
  --feature NAME                Feature name for seed/reference (default: example)
  --api-style flat|read-write|dto  API organization for seed/reference
  --ui-style flat|split         UI organization for seed/reference
  --http-client shared|feature  HTTP transport ownership for seed/reference
  --layer ROLE=NAME             Rename a layer in seed/reference; repeat for several roles
  --architecture-version 1|2    Select legacy variants or decision composition
  --blueprint ID                Starting blueprint for decision composition (v2)
  --decision ID=OPTION          Select an architectural decision (v2); repeat for different IDs
  --extension ID=true|false     Enable or disable an optional capability (v2)
  --schema                      Print the v2 architecture JSON Schema with decisions
  --help                        Show this help

Configuration:
  repoatlas init                Detect scopes, TypeScript projects and workspace boundaries
  paths.tests                   Optional dedicated test directory; use null if absent
  testing.roots                Mirrored or external test roots; multiple roots are supported
  paths.tsconfig                Primary production TS project used by type-locality
  typescript.lintProject        Single generated project used by typed ESLint
  typescript.projects           Detected frontend and shared-package projects
  tools.typecheck.projects      Frontend and package projects checked by RepoAtlas
  tools.knip.project            auto for per-workspace TS discovery, or an explicit project
  tools.knip.directory          Optional monorepo package directory, e.g. client`);
}
