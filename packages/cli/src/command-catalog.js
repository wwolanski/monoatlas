const diagnosticFormat = {
  value: "text|json",
  description: "Diagnostic output (default: tooling.tools.output.format in config, otherwise text).",
};
const jsonFormat = { value: "text|json", description: "Output format (default: json)." };
const textFormat = { value: "text|json", description: "Output format (default: text)." };
export const presentationOptions = {
  "--output": { value: "FILE", description: "Save the entire JSON result to a new file." },
  "--full": { description: "Write the full result to stdout." },
  "--select": { value: "POINTER", description: "Select a value by JSON Pointer, for example /diagnostics." },
  "--offset": { value: "N", description: "Skip N items in the selected collection." },
  "--limit": { value: "N", description: "Return at most N items from the selected collection." },
};

const eslintOptions = {
  "--checks-only": { description: "Run lint checks without ESLint." },
  "--eslint-only": { description: "Run ESLint without the other lint checks." },
};
const analysisOptions = {
  "--owner": { value: "ID", description: "Analyze a selected managed workspace; repeat for additional owners (mutually exclusive with --affected)." },
  "--affected": { value: "PATH", description: "Analyze workspaces affected by a changed repository path; repeat for additional paths (mutually exclusive with --owner)." },
  "--since": { value: "REF", description: "Select affected workspaces from changes between a Git commit and the working tree, including untracked files. Use it as the only scope selector." },
  "--workers": { value: "N", description: "Maximum analysis concurrency (positive integer)." },
  "--memory-budget": { value: "MB", description: "Total analysis memory budget in megabytes (positive integer)." },
  "--worker-memory": { value: "MB", description: "Memory budget per worker in megabytes (positive integer)." },
  "--timeout": { value: "MS", description: "Analysis timeout in milliseconds (positive integer)." },
  "--analysis-cache": { value: "DIR", description: "Opt-in directory for the analysis syntax cache." },
};
const architectureOptions = {
  "--feature": { value: "NAME", description: "Feature name to generate or display (default: example)." },
  "--preset": { value: "MODULE=PRESET@VERSION", description: "Select a versioned module preset for the named feature; e.g. backend-integration=standard@1 (requires --feature)." },
  "--layer": { value: "ROLE=NAME", description: "Rename a configurable layer; ui is fixed. Repeat for different roles, e.g. domain=model." },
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
  "--cache and additional file patterns are rejected before execution; file selection and rule controls come from .repoatlas.",
  "--checks-only and --eslint-only are mutually exclusive; they select only the lint portion of a check.",
];
const pathArgument = [{ name: "<path>", description: "Repository path, relative to the current directory or absolute inside the repository." }];

// Command names and option ownership are shared by argument validation and help.
export const commandCatalog = {
  check: {
    group: "verify",
    summary: "Run enabled architecture, structure and code quality checks.",
    arguments: [],
    passthrough: true,
    options: { "--format": diagnosticFormat, ...analysisOptions, ...eslintOptions,
      "--detailed": { description: "Include execution records, provider output, scope and coverage details in text output." } },
    examples: ["repoatlas check", "repoatlas check --since HEAD", "repoatlas check --output check.json"],
    notes: [...analysisNotes, ...eslintNotes, "--fix is available only with repoatlas lint."],
  },
  lint: {
    group: "verify",
    summary: "Run ESLint, type-locality and repository extension lint checks.",
    arguments: [],
    passthrough: true,
    options: { "--format": diagnosticFormat, ...analysisOptions, ...eslintOptions,
      "--fix": { description: "Write native ESLint autofixes, then analyze the updated files." } },
    examples: ["repoatlas lint", "repoatlas lint --fix", "repoatlas lint --eslint-only --fix"],
    notes: [...analysisNotes, ...eslintNotes,
      "--fix uses the configured ESLint rules, ignores and owner scope; remaining findings still determine the exit code.",
      "--fix cannot be combined with --checks-only."],
  },
  repo: {
    group: "verify",
    summary: "Run native and repository-defined checks.",
    arguments: [],
    options: { "--format": diagnosticFormat, ...analysisOptions },
    examples: ["repoatlas repo", "repoatlas repo --format json"],
    notes: analysisNotes,
  },
  typecheck: {
    group: "verify",
    summary: "Check configured TypeScript projects with noEmit.",
    arguments: [],
    options: { "--format": diagnosticFormat, ...analysisOptions },
    examples: ["repoatlas typecheck"],
    notes: analysisNotes,
  },
  "dead-code": {
    group: "verify",
    summary: "Find unused code with Knip.",
    arguments: [],
    options: { "--format": diagnosticFormat, ...analysisOptions },
    examples: ["repoatlas dead-code --format json"],
    notes: analysisNotes,
  },
  init: {
    group: "setup",
    summary: "Propose read-only adoption or create missing .repoatlas files.",
    arguments: [],
    options: {
      "--proposal": { description: "Inspect existing workspaces and propose adoption without writing files." },
      "--format": textFormat,
      "--no-install-scripts": { description: "Do not add a missing package.json check script during normal initialization." },
    },
    examples: ["repoatlas init --proposal", "repoatlas init --proposal --format json", "repoatlas init --no-install-scripts"],
    notes: ["--proposal is read-only and does not require an existing RepoAtlas configuration.",
      "Without --proposal, writes missing configuration files and adds a missing check script by default; preserves user-edited files.",
      "In application configs, source, feature and test paths derive from applications.<id>.root; paths.packages and paths.tsconfig remain configurable in .repoatlas/config.yaml."],
  },
  config: {
    group: "setup",
    summary: "Validate and display the canonical repository configuration.",
    arguments: [],
    usage: "--proposal [options]",
    options: { "--proposal": { description: "Validate and display the canonical model." }, "--format": jsonFormat },
    examples: ["repoatlas config --proposal", "repoatlas config --proposal --format text"],
    notes: ["Displays the declared and resolved models. Run repoatlas init when .repoatlas/config.yaml is missing."],
  },
  sync: {
    group: "setup",
    summary: "Reconcile declared tooling metadata with detected paths, TypeScript projects and Knip workspaces.",
    arguments: [],
    options: { "--dry-run": { description: "Preview changes without writing files." }, "--format": textFormat },
    examples: ["repoatlas sync --dry-run", "repoatlas sync"],
    notes: ["Requires .repoatlas/config.yaml. Reconciles declared tooling settings while preserving authored values and owner assignments."],
  },
  seed: {
    group: "setup",
    summary: "Create a runnable React, Node server or full-system project in the current directory.",
    arguments: [],
    options: { "--dry-run": { description: "Preview the generated project without writing files." },
      "--seed-preset": { value: "ID[@VERSION]", description: "Expand a versioned project recipe, such as warehouse-management@1; this is separate from feature-local --preset." },
      "--list-presets": { description: "List available versioned seed recipes." },
      "--design": { value: "FILE|-", description: "Generate the complete versioned design exported by web; use - for JSON on standard input." },
      "--profile": { value: "node-server|full-system", description: "Generate a minimal Node server or React+Fastify+contracts+pure system. Customize through the seed design API and --design." },
      ...architectureOptions, "--format": textFormat },
    examples: ["repoatlas seed --feature orders --dry-run", "repoatlas seed --feature orders", "repoatlas seed --dry-run", "repoatlas seed --design design.json --dry-run",
      "repoatlas seed --seed-preset warehouse-management@1 --dry-run", "repoatlas seed --list-presets", "repoatlas seed --profile full-system --dry-run",
      "repoatlas seed --dry-run --extension backend-integration=true --decision api-operations=read-write",
      "repoatlas seed --dry-run --feature orders --extension backend-integration=true --decision api-contracts=dto --preset backend-integration=simple@1 --feature-decision api-operations=read-write"],
    notes: ["After React generation: npm install; npx playwright install chromium; npm run dev. Verify with npm test, npm run build and npm run check. Seed never installs dependencies.",
      "The full-system profile uses fixed apps/client, apps/api, packages/contracts and packages/core roots, proxy transport and memory persistence. createSystemSeedDesign selects CORS, PostgreSQL and independent backend integrations; export that complete design and pass --design.",
      "The default application is applications.client with kind react-client and root client. Source, feature and test roots derive as client/src, client/src/features and client/tests. Choose another application root in the designer or createSeedDesign before exporting the complete --design document; its resolved paths are read-only projection data.",
      "Writes source, package and configuration files in the current directory. Conflicting files cause seed to stop.",
      "Use repoatlas init to prepare an existing repository without generating application code.",
      "Use --decision for template choices and --feature-decision for one named feature.",
      "Seed recipes are versioned starting configurations. They expand into a normal seed design; inspect the selected architecture and examples before continuing.",
      "A seed recipe owns its declared feature names and example owners. Explicit --feature must match the recipe's single default feature; rename owners in the seed design API together with their architecture and selections.",
      "--design preserves the design's owners, choices and selected fragments. Use --dry-run to preview it.",
      "Use repoatlas decisions --format text to discover decision IDs, choices and extension requirements."],
  },
  context: {
    group: "explore",
    summary: "Locate a declaration, its architectural owner, consumers and verification targets.",
    usage: "<path> [--symbol NAME] [options] | --symbol NAME [options]",
    arguments: pathArgument,
    options: { "--symbol": { value: "NAME", description: "Find an exact declaration name. Supply its path to disambiguate." }, "--format": textFormat },
    examples: ["repoatlas context --symbol OrderStore", "repoatlas context server/src/modules/orders/application/ports/store.ts --symbol OrderStore --format json"],
    notes: ["Reads local source and architecture declarations. Reported file and line locations point to relations in code.",
      "Static test associations link to related suites and gates. Test execution evidence is available through repoatlas tests run."],
  },
  review: {
    group: "verify",
    summary: "Compare findings, rule controls and dependencies in two saved analysis reports.",
    arguments: [{ name: "<before.json>", description: "Analysis report captured at the base revision." },
      { name: "<after.json>", description: "Analysis report captured after the change." }],
    options: { "--format": textFormat },
    examples: ["repoatlas repo --output /tmp/before.json", "repoatlas repo --output /tmp/after.json", "repoatlas review /tmp/before.json /tmp/after.json"],
    notes: ["Capture the base and changed revisions with the same analysis command and scope. Keep both files outside the repository so they stay out of analysis scope.",
      "Reads the two JSON files relative to the current directory. Review coverage and policy changes when interpreting a finding that disappeared."],
  },
  inspect: {
    group: "explore",
    summary: "Explain a path's architectural role, existence and related controls.",
    arguments: pathArgument,
    options: { "--format": jsonFormat },
    examples: ["repoatlas inspect client/src/features/orders --format text"],
    notes: ["Read-only. Does not run checks or load repository extensions. Coverage initially says not-run.",
      "Uses .repoatlas/config.yaml when present; reports no-profile if no architecture is configured."],
  },
  options: {
    group: "explore",
    summary: "Show architecture choices available at a repository path.",
    arguments: pathArgument,
    options: { "--format": jsonFormat,
      "--decision": { value: "ID", description: "Preview a decision change for the owner identified by the path; requires --value." },
      "--value": { value: "OPTION", description: "Candidate decision value; requires --decision." } },
    examples: ["repoatlas options client/src/features/orders/infrastructure/api --format text",
      "repoatlas options client/src/features/orders --decision ui-model --value directory --format json"],
    notes: ["Read-only. Use --decision with --value to preview configuration changes, rule activation and conflicts.",
      "Feature decisions require a feature path. Plan supported changes with repoatlas help plan."],
  },
  plan: {
    group: "change",
    summary: "Plan a repository or feature architecture change from a JSON request.",
    arguments: [{ name: "<request.json>", description: "JSON object identifying a supported change kind and its inputs." }],
    options: { "--format": jsonFormat, "--save": { value: "PLAN.json", description: "Explicitly save the computed plan to a new file; parent directory must exist." } },
    examples: ["repoatlas plan change-request.json --format text", "repoatlas plan change-request.json --save change-plan.json"],
    notes: ["Requires .repoatlas/config.yaml. Request filenames are relative to the current directory.",
      "--save requires an unused .json path inside the repository and outside the planned scope.",
      "Review status, blockers, limitations and manual tasks. Then run repoatlas validate-plan and repoatlas apply --dry-run with the saved plan."],
  },
  "validate-plan": {
    group: "change",
    summary: "Check plan integrity and whether its repository preconditions are current.",
    arguments: [{ name: "<plan.json>", description: "Previously saved repoatlas.change-plan/v3 JSON document." }],
    options: { "--format": jsonFormat },
    examples: ["repoatlas validate-plan change-plan.json"],
    notes: ["Read-only. A current plan is a review document; validation does not apply or authorize changes.",
      "Recomputes fingerprints and dependency impact; stale plans must be recomputed and reviewed."],
  },
  apply: {
    group: "change",
    summary: "Apply an eligible current architecture change plan.",
    arguments: [{ name: "<plan.json>", description: "Saved repoatlas.change-plan/v3 JSON document." }],
    options: { "--dry-run": { description: "Check applicability and preview changes without writing files." }, "--format": jsonFormat },
    examples: ["repoatlas apply change-plan.json --dry-run", "repoatlas apply change-plan.json"],
    notes: ["Use --dry-run to check the saved plan against the repository. Apply requires current preconditions, explicit automatic operations and resolved blockers. Rule and provider policy changes require separate review.", "An explicit apply command authorizes the planned repository writes. Eligible reviewable plans are verified with enabled checks; requires-work plans retain their semantic tasks and skip verification.",
      "If verification fails or execution is interrupted, inspect the result and use repoatlas recover-plan with the same saved plan. Recompute stale plans from their original request.",
      "Run the application's behavior tests after a successful change; repository checks do not prove runtime behavior."],
  },
  "recover-plan": {
    group: "change",
    summary: "Recover repository files from an interrupted plan application.",
    arguments: [{ name: "<plan.json>", description: "Saved plan used by repoatlas apply." }],
    options: { "--dry-run": { description: "Preview recovery without writing files." }, "--format": jsonFormat },
    examples: ["repoatlas recover-plan change-plan.json --dry-run", "repoatlas recover-plan change-plan.json"],
    notes: ["Recovery inspects the plan journal and restores files left by an interrupted application.", "Use the same plan JSON supplied to repoatlas apply."],
  },
  reference: {
    group: "explore",
    summary: "Show the reference tree for configured or default architecture choices.",
    arguments: [],
    options: { ...architectureOptions, "--format": textFormat },
    examples: ["repoatlas reference", "repoatlas reference --format json"],
    notes: ["Read-only. Without .repoatlas/config.yaml, architecture flags preview the default template choices; this is not a configured-repository reference.",
      "With .repoatlas/config.yaml, reports the declared applications and units; unqualified architecture flags are rejected. Run repoatlas reference without override flags to read configured choices.",
      "To preview an existing application's state change, see repoatlas help plan configure-state.",
      "Use repoatlas decisions --format text to discover supported choices and extensions."],
  },
  decisions: {
    group: "explore",
    summary: "List supported architecture decisions, choices and optional extensions.",
    arguments: [],
    options: { "--schema": { description: "Print the architecture JSON Schema (always JSON)." }, "--format": jsonFormat },
    examples: ["repoatlas decisions --format text", "repoatlas decisions --schema"],
    notes: ["Read-only. Does not require repository configuration. --schema describes YAML architecture fields, not CLI flags."],
  },
  rules: {
    group: "policy",
    summary: "Search registered RepoAtlas rules and project validations.",
    arguments: [],
    options: {
      "--search": { value: "QUERY", description: "Find an exact rule ID or match all case-insensitive terms across IDs, summaries, kinds, families, subjects and tags." },
      "--limit": { value: "N", description: "Maximum entries per page, from 1 to 50 (default: 20)." },
      "--offset": { value: "N", description: "Number of matching rules to skip (default: 0)." },
      "--format": textFormat,
    },
    examples: ['repoatlas rules --search "testing unit"', "repoatlas rules --offset 20", "repoatlas rules --format json"],
    notes: ["Loads repository extensions when present. Use repoatlas inspect-rule <ID> for built-in rules or repoatlas inspect-rule --workspace ID for repository rules."],
  },
  "inspect-rule": {
    group: "policy",
    summary: "Show a registered RepoAtlas rule's configuration API and guidance.",
    usage: "<ID> [options] | --workspace ID [options] | --provider-rule ID [options]",
    arguments: [{ name: "<ID>", description: "Built-in RepoAtlas rule ID, e.g. BOUNDARY-016. Use repoatlas rules to find IDs." }],
    options: {
      "--workspace": { value: "ID", description: "Load .repoatlas/index.js and inspect a rule in the workspace registry." },
      "--provider-rule": { value: "ID", description: "Inspect an upstream ESLint provider rule, e.g. @typescript-eslint/unbound-method." },
      "--format": jsonFormat,
    },
    examples: ["repoatlas inspect-rule BOUNDARY-016", "repoatlas inspect-rule --workspace CUSTOM-101", "repoatlas inspect-rule --provider-rule @typescript-eslint/unbound-method", "repoatlas inspect-rule BOUNDARY-016 --format text"],
    notes: ["A positional ID reads static built-in metadata. Choose one lookup mode.",
      "Use inspect/options <path> for the resolved owner, scope, parameters and activation origins."],
  },
  tests: {
    group: "verify",
    summary: "Inspect the testing contract, run suites and verify evidence.",
    arguments: [{ name: "<operation>", description: "A testing operation." }],
    passthrough: true,
    options: {
      "--suite": { value: "ID", description: "Select one declared test suite." },
      "--variant": { value: "ID", description: "Select a variant of the declared suite." },
      "--gate": { value: "ID", description: "Select a declared test gate." },
      "--force": { description: "Run every required gate variant, even when fresh evidence exists." },
      "--evidence": { value: "FILE", description: "Read a JSON evidence file." },
      "--profile": { value: "NAME", description: "Select a configuration example profile." },
      "--format": jsonFormat,
    },
    examples: ["repoatlas tests inspect", "repoatlas tests run --suite repository-unit", "repoatlas help tests run"],
    notes: ["Testing requires the declared testingSystem and tooling.testing configuration. Schema and examples also work in an unconfigured repository."],
  },
  report: {
    group: "verify",
    summary: "Read a saved JSON report or select a field from it.",
    arguments: [{ name: "<file>", description: "JSON file, relative to the current directory or absolute." }],
    options: { "--format": { value: "json", description: "Output format (default: json)." } },
    examples: ["repoatlas report check.json", "repoatlas report check.json --select /diagnostics --limit 10"],
    notes: ["Reads JSON data from disk."],
  },
  help: {
    summary: "Show help for a command group, a command or a command topic.",
    arguments: [{ name: "[topic]", description: "Command group, command or output options. Omit for the main menu." }],
    usage: "[topic ...]",
    options: {},
    examples: ["repoatlas check --help", "repoatlas help tests run", "repoatlas inspect --help"],
    notes: ["Help works without repository configuration."],
  },
};

export function commandUsage(command) {
  const definition = commandCatalog[command];
  const usage = definition.usage ?? [...definition.arguments.map(({ name }) => name), "[options]"].join(" ");
  return `repoatlas ${command} ${usage}`;
}

export async function commandNotes(command) {
  const notes = commandCatalog[command].notes;
  if (command !== "seed") return notes;
  const { seedRuntimeCatalog } = await import("@repoatlas/analyzer/architecture");
  const reactRuntime = seedRuntimeCatalog["react-vite"];
  return [...notes,
    `react-vite v${reactRuntime.version}: React ${reactRuntime.dependencies.react}, Vite ${reactRuntime.devDependencies.vite}, TypeScript ${reactRuntime.devDependencies.typescript}, Playwright ${reactRuntime.devDependencies["@playwright/test"]}; Node ${reactRuntime.engines.node}. Feature paths are derived from the application root; browser journeys remain under its tests/e2e directory.`];
}
