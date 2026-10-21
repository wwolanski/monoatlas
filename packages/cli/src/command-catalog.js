import { seedRuntimeCatalog } from "@repoatlas/analyzer/architecture";

const reactRuntime = seedRuntimeCatalog["react-vite"];
const diagnosticFormat = {
  value: "text|json",
  description: "Diagnostic output (default: tools.output.format in config, otherwise text).",
};
const jsonFormat = { value: "text|json", description: "Output format (default: json)." };
const textFormat = { value: "text|json", description: "Output format (default: text)." };
const eslintOptions = {
  "--checks-only": { description: "Run lint checks without ESLint." },
  "--eslint-only": { description: "Run ESLint without the other lint checks." },
};
const architectureOptions = {
  "--feature": { value: "NAME", description: "Feature name to generate or display (default: example)." },
  "--preset": { value: "MODULE=PRESET@VERSION", description: "Select a versioned module preset for the named feature; e.g. backend-integration=standard@1 (requires --feature)." },
  "--layer": { value: "ROLE=NAME", description: "Rename a layer; repeat for different roles, e.g. ui=presentation." },
  "--blueprint": { value: "ID", description: "Starting architecture blueprint; list IDs with repoatlas decisions." },
  "--decision": { value: "ID=OPTION", description: "Select a repository/template-scoped architecture choice; repeat for different IDs." },
  "--feature-decision": { value: "ID=OPTION", description: "Select a decision for the named feature only; requires --feature and rejects repository-scoped decisions." },
  "--extension": { value: "ID=true|false", description: "Enable or disable an architecture capability; repeat for different IDs." },
};
const analysisNotes = [
  "Requires .repoatlas/config.yaml. Run repoatlas init to prepare an existing repository.",
  "Analysis does not create or update RepoAtlas configuration files.",
];
const eslintNotes = [
  "Additional file patterns and ESLint options, e.g. --fix or --cache, are forwarded to ESLint only.",
  "--fix modifies only findings with an ESLint autofix; other findings still require the repair described in their diagnostics. RepoAtlas owns ESLint config, reporting and failure policy.",
  "--checks-only and --eslint-only are mutually exclusive; they select only the lint portion of a check.",
];
const pathArgument = [{ name: "<path>", description: "Repository path, relative to the current directory or absolute inside the repository." }];

// Command names and option ownership are shared by argument validation and help.
export const commandCatalog = {
  check: {
    group: "Check code",
    summary: "Run all enabled quality checks (default command).",
    arguments: [],
    passthrough: true,
    options: { "--format": diagnosticFormat, ...eslintOptions },
    examples: ["repoatlas check", "repoatlas check --format json"],
    notes: [...analysisNotes, ...eslintNotes],
  },
  lint: {
    group: "Check code",
    summary: "Run ESLint, type-locality and repository extension lint checks.",
    arguments: [],
    passthrough: true,
    options: { "--format": diagnosticFormat, ...eslintOptions },
    examples: ["repoatlas lint", "repoatlas lint --eslint-only --fix"],
    notes: [...analysisNotes, ...eslintNotes],
  },
  repo: {
    group: "Check code",
    summary: "Run native and repository-defined checks.",
    arguments: [],
    options: { "--format": diagnosticFormat },
    examples: ["repoatlas repo", "repoatlas repo --format json"],
    notes: analysisNotes,
  },
  typecheck: {
    group: "Check code",
    summary: "Check configured TypeScript projects with noEmit.",
    arguments: [],
    options: { "--format": diagnosticFormat },
    examples: ["repoatlas typecheck"],
    notes: analysisNotes,
  },
  "dead-code": {
    group: "Check code",
    summary: "Find unused code with Knip.",
    arguments: [],
    options: { "--format": diagnosticFormat },
    examples: ["repoatlas dead-code --format json"],
    notes: analysisNotes,
  },
  init: {
    group: "Set up a repository",
    summary: "Detect an existing repository and create missing .repoatlas files.",
    arguments: [],
    options: { "--no-install-scripts": { description: "Do not add a missing package.json check script." } },
    examples: ["repoatlas init", "repoatlas init --no-install-scripts"],
    notes: ["Writes missing configuration files and adds a missing check script by default; preserves user-edited files.",
      "Settings such as paths.source and tools.typecheck.projects are YAML keys in .repoatlas/config.yaml."],
  },
  sync: {
    group: "Set up a repository",
    summary: "Refresh detected paths, TypeScript projects and Knip workspaces.",
    arguments: [],
    options: { "--dry-run": { description: "Preview changes without writing files." }, "--format": textFormat },
    examples: ["repoatlas sync --dry-run", "repoatlas sync"],
    notes: ["Requires .repoatlas/config.yaml. Updates detected settings while preserving manual configuration."],
  },
  seed: {
    group: "Set up a repository",
    summary: "Create a runnable React + Vite project in the current directory.",
    arguments: [],
    options: { "--dry-run": { description: "Preview the generated project without writing files." },
      "--design": { value: "FILE|-", description: "Generate the complete versioned design exported by web; use - for JSON on standard input." },
      ...architectureOptions, "--format": textFormat },
    examples: ["repoatlas seed --feature orders --dry-run", "repoatlas seed --feature orders", "repoatlas seed --dry-run", "repoatlas seed --design design.json --dry-run",
      "repoatlas seed --dry-run --extension backend-integration=true --decision api-operations=read-write",
      "repoatlas seed --dry-run --feature orders --extension backend-integration=true --decision api-contracts=dto --preset backend-integration=simple@1 --feature-decision api-operations=read-write"],
    notes: ["After React generation: npm install; npx playwright install chromium; npm run dev. Verify with npm test, npm run build and npm run check. Seed never installs dependencies.",
      `react-vite v${reactRuntime.version}: React ${reactRuntime.dependencies.react}, Vite ${reactRuntime.devDependencies.vite}, TypeScript ${reactRuntime.devDependencies.typescript}, Playwright ${reactRuntime.devDependencies["@playwright/test"]}; Node ${reactRuntime.engines.node}. Feature paths must be inside the source root, with a separate external tests root.`,
      "Writes source, package and configuration files in the current directory; does not overwrite conflicting files.",
      "Use repoatlas init to prepare an existing repository without generating application code.",
      "Use --decision for repository/template choices and --feature-decision for one named feature.",
      "--design preserves all feature instances, local choices, paths and selected optional fragments; combine it only with --dry-run and --format.",
      "Use repoatlas decisions --format text to discover decision IDs, choices and extension requirements."],
  },
  inspect: {
    group: "Explore architecture",
    summary: "Explain a path's architectural role, existence and related controls.",
    arguments: pathArgument,
    options: { "--format": jsonFormat },
    examples: ["repoatlas inspect src/features/orders --format text"],
    notes: ["Read-only. Does not run checks or load repository extensions. Coverage initially says not-run.",
      "Uses .repoatlas/config.yaml when present; reports no-profile if no architecture is configured."],
  },
  options: {
    group: "Explore architecture",
    summary: "Show architecture choices available at a repository path.",
    arguments: pathArgument,
    options: { "--format": jsonFormat },
    examples: ["repoatlas options src/features/orders/infrastructure/api --format text"],
    notes: ["This command describes architecture choices, not CLI flags. Use repoatlas <command> --help for CLI flags.",
      "Returns the same read-only inspection as inspect, including availability reasons and control coverage.",
      "Does not run checks or change choices. Requires a configured architecture to report available choices.",
      "For an existing feature, use repoatlas plan --help to discover supported changes. Other choices require editing .repoatlas/config.yaml and adapting the code, then running repoatlas check."],
  },
  plan: {
    group: "Plan architecture changes",
    summary: "Review a repository or feature architecture change from a JSON request.",
    arguments: [{ name: "<request.json>", description: "JSON object with kind and either feature-local choices or an explicit repository scope." }],
    options: { "--format": jsonFormat, "--save": { value: "PLAN.json", description: "Explicitly save the computed plan to a new file; parent directory must exist." } },
    examples: ["repoatlas plan change-request.json --format text", "repoatlas plan change-request.json --save change-plan.json"],
    requestExamples: [
      {
        description: "Add a feature using inherited choices",
        request: { kind: "add-feature", feature: "billing" },
      },
      {
        description: "Add a feature with a local backend-integration preset",
        request: { kind: "add-feature", feature: "billing", extensions: { "backend-integration": true },
          presets: { "backend-integration": { preset: "advanced", version: 1 } } },
      },
      {
        description: "Move an existing flat API file into the read boundary (use your actual paths)",
        request: { kind: "organize-api", feature: "orders", decisions: { "api-operations": "read-write" },
          moves: [{ from: "src/features/orders/infrastructure/api/load.ts", to: "src/features/orders/infrastructure/api/read/load.ts" }] },
      },
      {
        description: "Configure the TanStack Query integration for an existing feature",
        request: { kind: "configure-library", feature: "orders", decisions: { "server-cache-library": "tanstack-query" } },
      },
      {
        description: "Configure shared UI state and its React binding for an existing feature",
        request: { kind: "configure-state", feature: "orders", extensions: { "ui-state": true },
          decisions: { "ui-state-engine": "react", "ui-state-selectors": "directory", "ui-hooks": "directory" } },
      },
      {
        description: "Configure repository global state without changing feature state choices",
        request: { kind: "configure-state", scope: { kind: "repository" }, extensions: { "global-state": true },
          decisions: { "global-state-engine": "react" } },
      },
    ],
    notes: ["Calculation is read-only. Requires an existing architecture in .repoatlas/config.yaml; does not load extensions or run checks.",
      "Supported kinds: add-feature, organize-api, configure-library, and configure-state. Flat to read-write API migrations require explicit {from, to} moves; mixed responsibilities require a prepared code split.",
      "configure-library accepts one library decision from the integration catalog and optional boolean choices for that library's prerequisite extensions. It plans configuration, required structures, and package declarations while listing source or runtime work for review.",
      "Feature configure-state accepts feature state choices and UI-local ui-hooks/ui-model choices. Repository configure-state uses scope: { kind: repository } and accepts only repository global-state choices. Both forms plan required directories and configuration changes while listing consumer/lifecycle work; neither rewrites or wires existing state code.",
      "Other request fields: kind, feature, scope, decisions, extensions, presets, moves, policy. Feature decisions/extensions/presets are local patches; a null value restores inheritance. Repository scope is supported only for global-state configure-state requests. organize-api accepts only backend-integration choices.",
      "Use repoatlas options <feature-path> for feature choices or repoatlas options <source>/app/state for global-state choices and reasons, including before enabling global state. repoatlas decisions lists valid IDs, values, scope, dependencies and presets.",
      "policy may contain rules replacements, ignores, and tools enabled flags. Policy changes need separate review and are not automatically applied.",
      "Paths inside moves are relative to the repository root. Request and --save filenames are relative to the current directory. --save requires a new .json path inside the repository, outside the planned scope.",
      "Inspect status, tasks, blockers and limitations even when the command succeeds. A requires-work library or state plan can apply its reviewed mechanical operations, but semantic tasks remain and checks are not run.",
      "Next: repoatlas validate-plan change-plan.json; repoatlas apply change-plan.json --dry-run; repoatlas apply change-plan.json.",
      "Plans remain review documents. Eligible plans without manual tasks, blockers or policy changes can be applied with repoatlas apply. Library/state plans with semantic tasks apply only their reviewed mechanical operations and report that checks were not run."],
  },
  "validate-plan": {
    group: "Plan architecture changes",
    summary: "Check plan integrity and whether its repository preconditions are current.",
    arguments: [{ name: "<plan.json>", description: "Previously saved repoatlas.change-plan/v1 JSON document." }],
    options: { "--format": jsonFormat },
    examples: ["repoatlas validate-plan change-plan.json"],
    notes: ["Read-only. A current plan is a review document; validation does not apply or authorize changes.",
      "Recomputes fingerprints and dependency impact; stale plans must be recomputed and reviewed."],
  },
  apply: {
    group: "Plan architecture changes",
    summary: "Apply an eligible current architecture change plan.",
    arguments: [{ name: "<plan.json>", description: "Saved repoatlas.change-plan/v1 JSON document." }],
    options: { "--dry-run": { description: "Check applicability and preview changes without writing files." }, "--format": jsonFormat },
    examples: ["repoatlas apply change-plan.json --dry-run", "repoatlas apply change-plan.json"],
    notes: ["Applies eligible add-feature plans, explicit flat to read-write API migrations, and mechanical operations from requires-work library or state plans. Plans with blockers or policy changes cannot be applied.", "An explicit apply command authorizes the planned repository writes. Eligible reviewable plans are verified with enabled checks; requires-work library/state plans retain their semantic tasks and skip verification.",
      "If verification fails or execution is interrupted, inspect the result and use repoatlas recover-plan with the same saved plan. Recompute stale plans from their original request.",
      "Run the application's behavior tests after a successful change; repository checks do not prove runtime behavior."],
  },
  "recover-plan": {
    group: "Plan architecture changes",
    summary: "Recover repository files from an interrupted plan application.",
    arguments: [{ name: "<plan.json>", description: "Saved plan used by repoatlas apply." }],
    options: { "--dry-run": { description: "Preview recovery without writing files." }, "--format": jsonFormat },
    examples: ["repoatlas recover-plan change-plan.json --dry-run", "repoatlas recover-plan change-plan.json"],
    notes: ["Recovery inspects the plan journal and restores files left by an interrupted application.", "Use the same plan JSON supplied to repoatlas apply."],
  },
  reference: {
    group: "Explore architecture",
    summary: "Show the reference tree for configured or default architecture choices.",
    arguments: [],
    options: { ...architectureOptions, "--format": textFormat },
    examples: ["repoatlas reference --feature orders", "repoatlas reference --feature orders --extension backend-integration=true --decision api-contracts=dto --preset backend-integration=simple@1 --feature-decision api-operations=read-write", "repoatlas reference --decision api-operations=read-write --extension backend-integration=true"],
    notes: ["Read-only. Uses configured choices when available; flags preview overrides without saving them.",
      "Use --decision for repository/template choices and --feature-decision for one named feature.",
      "To persist existing-repository changes, use a supported plan/apply operation or edit .repoatlas/config.yaml, adapt affected code and run repoatlas check.",
      "Use repoatlas decisions --format text to discover supported choices and extensions."],
  },
  decisions: {
    group: "Explore architecture",
    summary: "List supported architecture decisions, choices and optional extensions.",
    arguments: [],
    options: { "--schema": { description: "Print the architecture JSON Schema (always JSON)." }, "--format": jsonFormat },
    examples: ["repoatlas decisions --format text", "repoatlas decisions --schema"],
    notes: ["Read-only. Does not require repository configuration. --schema describes YAML architecture fields, not CLI flags."],
  },
  rules: {
    group: "Explore rules",
    summary: "List registered RepoAtlas rule IDs and summaries as JSON.",
    arguments: [],
    options: {},
    examples: ["repoatlas rules"],
    notes: ["Output is always JSON. Does not require configuration; loads repository extensions when present.",
      "The catalog contains registered RepoAtlas rules. Checks also execute ESLint provider rules; their diagnostics keep the provider rule name when no RepoAtlas ID is registered.",
      "Use repoatlas inspect-rule <ID> for full rule metadata."],
  },
  "inspect-rule": {
    group: "Explore rules",
    summary: "Show a registered RepoAtlas rule's configuration API and guidance.",
    arguments: [{ name: "<ID>", description: "Rule ID, e.g. ARCH-020. Use repoatlas rules to list IDs." }],
    options: { "--format": jsonFormat },
    examples: ["repoatlas inspect-rule ARCH-020", "repoatlas inspect-rule ARCH-020 --format text"],
    notes: ["Does not require configuration; loads repository extensions when present. Does not run checks."],
  },
  help: {
    group: "Get help",
    summary: "Show general help or help for one command.",
    arguments: [{ name: "[command]", description: "Command to explain; omit for the command list." }],
    options: {},
    examples: ["repoatlas help", "repoatlas help seed", "repoatlas seed --help"],
    notes: ["Equivalent to --help or <command> --help. Works without repository configuration and does not write files."],
  },
};

export function commandUsage(command) {
  const definition = commandCatalog[command];
  return [`repoatlas ${command}`, ...definition.arguments.map(({ name }) => name), "[options]",
    ...(definition.passthrough ? ["[eslint args]"] : [])].join(" ");
}
