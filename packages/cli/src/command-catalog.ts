export type BrowserOperationMutation =
  | { effect: "read" }
  | { effect: "write" }
  | { effect: "conditional"; writeWhen: Array<{ flag: string; present: boolean }> }
  | { effect: "execute"; mayWrite?: boolean }
  | { effect: "operation"; operations: Record<string, BrowserOperationMutation> };

export interface CommandOption {
  value?: string;
  description: string;
}

export interface CommandDefinition {
  group?: string;
  summary: string;
  arguments: { name: string; description: string }[];
  argumentForms?: {
    id: string;
    summary: string;
    usage: string;
    requiredArguments?: number[];
    requiredOptions?: string[];
  }[];
  usage?: string;
  passthrough?: boolean;
  mutation?: BrowserOperationMutation;
  options: Record<string, CommandOption>;
  examples: string[];
  notes: string[];
}

const diagnosticFormat = {
  value: "text|json",
  description: "Diagnostic output (default: tooling.tools.output.format in config, otherwise text).",
};
const jsonFormat = { value: "text|json", description: "Output format (default: json)." };
const textFormat = { value: "text|json", description: "Output format (default: text)." };
export const presentationOptions: Record<string, CommandOption> = {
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
  "--analysis-cache": { value: "DIR", description: "External directory for syntax facts and persistent analysis results." },
};
const architectureOptions = {
  "--feature": { value: "NAME", description: "Feature name to generate or display (default: example)." },
  "--preset": { value: "MODULE=PRESET@VERSION", description: "Select a versioned module preset for the named feature; e.g. backend-integration=standard@1 (requires --feature)." },
  "--layer": { value: "ROLE=NAME", description: "Rename a configurable layer; ui is fixed. Repeat for different roles, e.g. domain=model." },
  "--blueprint": { value: "ID", description: "Starting architecture blueprint; list IDs with matlas decisions." },
  "--decision": { value: "ID=OPTION", description: "Select a repository/template-scoped architecture choice; repeat for different IDs." },
  "--feature-decision": { value: "ID=OPTION", description: "Select a decision for the named feature only; requires --feature and rejects repository-scoped decisions." },
  "--extension": { value: "ID=true|false", description: "Enable or disable an architecture capability; repeat for different IDs." },
};
const analysisNotes = [
  "Requires .monoatlas/config.yaml. Run matlas init to prepare an existing repository.",
  "Analysis does not create or update MonoAtlas configuration files.",
];
const eslintNotes = [
  "--cache and additional file patterns are rejected before execution; file selection and rule controls come from .monoatlas.",
  "--checks-only and --eslint-only are mutually exclusive; they select only the lint portion of a check.",
];
const pathArgument = [{ name: "<path>", description: "Repository path, relative to the current directory or absolute inside the repository." }];

// Command names and option ownership are shared by argument validation and help.
export const commandCatalog: Record<string, CommandDefinition> = {
  check: {
    group: "verify",
    summary: "Run enabled architecture, structure and code quality checks.",
    arguments: [],
    passthrough: true,
    options: { "--format": diagnosticFormat, ...analysisOptions, ...eslintOptions,
      "--detailed": { description: "Include execution records, provider output, scope and coverage details in text output." } },
    examples: ["matlas check", "matlas check --since HEAD", "matlas check --output check.json"],
    notes: [...analysisNotes, ...eslintNotes,
      "Check chooses worker count and memory budget from available CPU and RAM. Explicit limits take precedence.",
      "Use --select /performance/resources to inspect pool capacity and scheduled tasks.",
      "--fix is available only with matlas lint."],
  },
  watch: {
    group: "verify",
    summary: "Keep the repository context index warm as files change.",
    arguments: [],
    options: { "--check": { description: "Run matlas check after each context refresh." } },
    examples: ["matlas watch", "matlas watch --check"],
    notes: ["Runs in the foreground until stopped with Ctrl+C or a termination signal.",
      "Each refresh runs in a fresh Node.js process and requires MONOATLAS_ANALYSIS_CACHE to remain enabled.",
      "After 300 ms of quiet, watch logs the number of distinct changed paths. Changes during a refresh queue one more run.",
      "The watcher skips .cache, .git, node_modules, .codegraph, test-results and playwright-report. It watches .monoatlas configuration."],
  },
  lint: {
    group: "verify",
    summary: "Run ESLint, type-locality and repository extension lint checks.",
    arguments: [],
    passthrough: true,
    mutation: { effect: "conditional", writeWhen: [{ flag: "--fix", present: true }] },
    options: { "--format": diagnosticFormat, ...analysisOptions, ...eslintOptions,
      "--fix": { description: "Write native ESLint autofixes, then analyze the updated files." } },
    examples: ["matlas lint", "matlas lint --fix", "matlas lint --eslint-only --fix"],
    notes: [...analysisNotes, ...eslintNotes,
      "--fix uses the configured ESLint rules, ignores and owner scope; remaining findings still determine the exit code.",
      "--fix cannot be combined with --checks-only."],
  },
  repo: {
    group: "verify",
    summary: "Run native and repository-defined checks.",
    arguments: [],
    options: { "--format": diagnosticFormat, ...analysisOptions },
    examples: ["matlas repo", "matlas repo --format json"],
    notes: analysisNotes,
  },
  typecheck: {
    group: "verify",
    summary: "Check configured TypeScript projects with noEmit.",
    arguments: [],
    options: { "--format": diagnosticFormat, ...analysisOptions },
    examples: ["matlas typecheck"],
    notes: analysisNotes,
  },
  "dead-code": {
    group: "verify",
    summary: "Find unused code with Knip.",
    arguments: [],
    options: { "--format": diagnosticFormat, ...analysisOptions },
    examples: ["matlas dead-code --format json"],
    notes: analysisNotes,
  },
  routes: {
    group: "change",
    summary: "Inspect Fastify route contracts and prepare a reviewed declaration plan.",
    mutation: { effect: "conditional", writeWhen: [{ flag: "--save", present: true }] },
    arguments: [{ name: "<applicationId>", description: "Declared node-server application ID." }],
    options: {
      "--adopt": { value: "METHOD /path", description: "Select one new or changed route proposal; repeat once per route." },
      "--adopt-weaker": { value: "METHOD /path", description: "Explicitly accept a proposal that weakens an existing route requirement; repeat once per route." },
      "--expected-fingerprint": { value: "FINGERPRINT", description: "Require the route inventory to match the fingerprint reviewed in a previous inspection." },
      "--save": { value: "PLAN.json", description: "Save the reviewed change plan to a new JSON file." },
      "--format": jsonFormat,
    },
    examples: ["matlas routes api", "matlas routes api --adopt 'GET /v1/items/:id' --save .monoatlas/changes/routes.json"],
    notes: ["Route inspection is read only. Only complete new or changed proposals can be selected.",
      "Use --adopt-weaker only when the proposed contract removes an existing body, query or response requirement.",
      "Saving creates a plan document. It does not update configuration; review and apply the plan explicitly.",
      "Use --expected-fingerprint when adopting routes selected from an earlier inspection."],
  },
  init: {
    group: "setup",
    summary: "Propose read-only adoption or create missing .monoatlas files.",
    mutation: { effect: "conditional", writeWhen: [{ flag: "--proposal", present: false }] },
    arguments: [],
    options: {
      "--proposal": { description: "Inspect existing workspaces and propose adoption without writing files." },
      "--format": textFormat,
      "--no-install-scripts": { description: "Do not add a missing package.json check script during normal initialization." },
    },
    examples: ["matlas init --proposal", "matlas init --proposal --format json", "matlas init --no-install-scripts"],
    notes: ["--proposal is read-only and does not require an existing MonoAtlas configuration.",
      "Without --proposal, writes missing configuration files and adds a missing check script by default; preserves user-edited files.",
      "In application configs, source, feature and test paths derive from applications.<id>.root; paths.packages and paths.tsconfig remain configurable in .monoatlas/config.yaml."],
  },
  config: {
    group: "setup",
    summary: "Validate and display the canonical repository configuration.",
    arguments: [],
    usage: "--proposal [options]",
    options: { "--proposal": { description: "Validate and display the canonical model." }, "--format": jsonFormat },
    examples: ["matlas config --proposal", "matlas config --proposal --format text"],
    notes: ["Displays the declared and resolved models. Run matlas init when .monoatlas/config.yaml is missing."],
  },
  sync: {
    group: "setup",
    summary: "Reconcile declared tooling metadata with detected paths, TypeScript projects and Knip workspaces.",
    mutation: { effect: "conditional", writeWhen: [{ flag: "--dry-run", present: false }] },
    arguments: [],
    options: { "--dry-run": { description: "Preview changes without writing files." }, "--format": textFormat },
    examples: ["matlas sync --dry-run", "matlas sync"],
    notes: ["Requires .monoatlas/config.yaml. Reconciles declared tooling settings while preserving authored values and owner assignments."],
  },
  seed: {
    group: "setup",
    summary: "Create a runnable React, Node server or full-system project in the current directory.",
    mutation: { effect: "conditional", writeWhen: [
      { flag: "--dry-run", present: false }, { flag: "--list-presets", present: false },
    ] },
    arguments: [],
    options: { "--dry-run": { description: "Preview the generated project without writing files." },
      "--seed-preset": { value: "ID[@VERSION]", description: "Expand a versioned project recipe, such as warehouse-management@1; this is separate from feature-local --preset." },
      "--list-presets": { description: "List available versioned seed recipes." },
      "--design": { value: "FILE|-", description: "Generate from a complete versioned design. A Node server design selects HTTP, schedule and workers. Use - for JSON on standard input." },
      "--profile": { value: "node-server|full-system", description: "Generate a minimal Node server or React+Fastify+contracts+pure system. Customize through the seed design API and --design." },
      ...architectureOptions, "--format": textFormat },
    examples: ["matlas seed --feature orders --dry-run", "matlas seed --feature orders", "matlas seed --dry-run", "matlas seed --design design.json --dry-run",
      "matlas seed --seed-preset warehouse-management@1 --dry-run", "matlas seed --list-presets", "matlas seed --profile full-system --dry-run",
      "matlas seed --dry-run --extension backend-integration=true --decision api-operations=read-write",
      "matlas seed --dry-run --feature orders --extension backend-integration=true --decision api-contracts=dto --preset backend-integration=simple@1 --feature-decision api-operations=read-write"],
    notes: ["After React generation: npm install; npx playwright install chromium; npm run dev. Verify with npm test, npm run build and npm run check. Seed never installs dependencies.",
      "The full-system profile uses fixed apps/client, apps/api, packages/contracts and packages/core roots, proxy transport and memory persistence. createSystemSeedDesign selects CORS, PostgreSQL and independent backend integrations; export that complete design and pass --design.",
      "The default application is applications.client with kind react-client and root client. Source, feature and test roots derive as client/src, client/src/features and client/tests. Choose another application root in the designer or createSeedDesign before exporting the complete --design document; its resolved paths are read-only projection data.",
      "Writes source, package and configuration files in the current directory. Conflicting files cause seed to stop.",
      "Use matlas init to prepare an existing repository without generating application code.",
      "Use --decision for template choices and --feature-decision for one named feature.",
      "Seed recipes are versioned starting configurations. They expand into a normal seed design; inspect the selected architecture and examples before continuing.",
      "A seed recipe owns its declared feature names and example owners. Explicit --feature must match the recipe's single default feature; rename owners in the seed design API together with their architecture and selections.",
      "--design preserves the design's owners, choices and selected fragments. Use --dry-run to preview it.",
      "Use matlas decisions --format text to discover decision IDs, choices and extension requirements."],
  },
  context: {
    group: "explore",
    summary: "Locate a declaration, its architectural owner, consumers and verification targets.",
    usage: "<path> [--symbol NAME] [options] | --symbol NAME [options]",
    arguments: pathArgument,
    argumentForms: [
      { id: "path", summary: "Look up a repository path", usage: "<path> [--symbol NAME] [options]", requiredArguments: [0] },
      { id: "symbol", summary: "Look up a declaration by name", usage: "--symbol NAME [options]", requiredOptions: ["--symbol"] },
    ],
    options: { "--symbol": { value: "NAME", description: "Find an exact declaration name. Supply its path to disambiguate." }, "--format": textFormat },
    examples: ["matlas context --symbol OrderStore", "matlas context server/src/modules/orders/application/ports/store.ts --symbol OrderStore --format json"],
    notes: ["Reads local source and architecture declarations. Reported file and line locations point to relations in code.",
      "Static test associations link to related suites and gates. Test execution evidence is available through matlas tests run."],
  },
  review: {
    group: "verify",
    summary: "Compare findings, rule controls and dependencies in two saved analysis reports.",
    arguments: [{ name: "<before.json>", description: "Analysis report captured at the base revision." },
      { name: "<after.json>", description: "Analysis report captured after the change." }],
    options: { "--format": textFormat },
    examples: ["matlas repo --output /tmp/before.json", "matlas repo --output /tmp/after.json", "matlas review /tmp/before.json /tmp/after.json"],
    notes: ["Capture the base and changed revisions with the same analysis command and scope. Keep both files outside the repository so they stay out of analysis scope.",
      "Reads the two JSON files relative to the current directory. Review coverage and policy changes when interpreting a finding that disappeared."],
  },
  inspect: {
    group: "explore",
    summary: "Explain a path's architectural role, existence and related controls.",
    arguments: pathArgument,
    options: { "--format": jsonFormat },
    examples: ["matlas inspect client/src/features/orders --format text"],
    notes: ["Read-only. Does not run checks or load repository extensions. Coverage initially says not-run.",
      "Uses .monoatlas/config.yaml when present; reports no-profile if no architecture is configured."],
  },
  options: {
    group: "explore",
    summary: "Show architecture choices available at a repository path.",
    usage: "<path> [options] | --owner application:<id>|package:<id> [--set OPTION=JSON] [options]",
    arguments: pathArgument,
    options: { "--format": jsonFormat,
      "--owner": { value: "OWNER", description: "Inspect the canonical projection for application:<id> or package:<id>; server applications show typed HTTP options." },
      "--set": { value: "OPTION=JSON", description: "Preview a complete HTTP runtime option value; use canonical IDs such as rate-limit and openapi-export." },
      "--decision": { value: "ID", description: "Preview a React decision change for the owner identified by the path. Requires --value." },
      "--value": { value: "OPTION", description: "Candidate decision value; requires --decision." } },
    examples: ["matlas options client/src/features/orders/infrastructure/api --format text",
      "matlas options client/src/features/orders --decision ui-model --value directory --format json",
      "matlas options --owner application:api",
      "matlas options --owner package:contracts",
      "matlas options --owner application:api --set 'rate-limit={\"max\":100,\"timeWindowMs\":60000}'"],
    notes: ["Read-only. Use --decision with --value to preview configuration changes, rule activation and conflicts.",
      "Use --owner application:<id> or package:<id> to inspect that owner's canonical repository projection. Node server applications expose typed HTTP runtime options; --set previews one complete value and does not write configuration.",
      "Feature decisions require a feature path. Plan server changes with matlas help plan configure-server."],
  },
  plan: {
    group: "change",
    summary: "Plan a repository or feature architecture change from a JSON request.",
    mutation: { effect: "conditional", writeWhen: [{ flag: "--save", present: true }] },
    arguments: [{ name: "<request.json>", description: "JSON object identifying a supported change kind and its inputs." }],
    options: { "--format": jsonFormat, "--save": { value: "PLAN.json", description: "Explicitly save the computed plan to a new file; parent directory must exist." } },
    examples: ["matlas plan change-request.json --format text", "matlas plan change-request.json --save change-plan.json"],
    notes: ["Requires .monoatlas/config.yaml. Request filenames are relative to the current directory.",
      "--save requires an unused .json path inside the repository and outside the planned scope.",
      "Review status, blockers, limitations and manual tasks. Then run matlas validate-plan and matlas apply --dry-run with the saved plan."],
  },
  "validate-plan": {
    group: "change",
    summary: "Check plan integrity and whether its repository preconditions are current.",
    arguments: [{ name: "<plan.json>", description: "Previously saved monoatlas.change-plan/v3 JSON document." }],
    options: { "--format": jsonFormat },
    examples: ["matlas validate-plan change-plan.json"],
    notes: ["Read-only. A current plan is a review document; validation does not apply or authorize changes.",
      "Recomputes fingerprints and dependency impact; stale plans must be recomputed and reviewed."],
  },
  apply: {
    group: "change",
    summary: "Apply an eligible current architecture change plan.",
    mutation: { effect: "conditional", writeWhen: [{ flag: "--dry-run", present: false }] },
    arguments: [{ name: "<plan.json>", description: "Saved monoatlas.change-plan/v3 JSON document." }],
    options: { "--dry-run": { description: "Check applicability and preview changes without writing files." }, "--format": jsonFormat },
    examples: ["matlas apply change-plan.json --dry-run", "matlas apply change-plan.json"],
    notes: ["Use --dry-run to check the saved plan against the repository. Apply requires current preconditions, explicit automatic operations and resolved blockers. Rule and provider policy changes require separate review.", "An explicit apply command authorizes the planned repository writes. Eligible reviewable plans are verified with enabled checks; requires-work plans retain their semantic tasks and skip verification.",
      "If verification fails or execution is interrupted, inspect the result and use matlas recover-plan with the same saved plan. Recompute stale plans from their original request.",
      "Run the application's behavior tests after a successful change; repository checks do not prove runtime behavior."],
  },
  "recover-plan": {
    group: "change",
    summary: "Recover repository files from an interrupted plan application.",
    mutation: { effect: "conditional", writeWhen: [{ flag: "--dry-run", present: false }] },
    arguments: [{ name: "<plan.json>", description: "Saved plan used by matlas apply." }],
    options: { "--dry-run": { description: "Preview recovery without writing files." }, "--format": jsonFormat },
    examples: ["matlas recover-plan change-plan.json --dry-run", "matlas recover-plan change-plan.json"],
    notes: ["Recovery inspects the plan journal and restores files left by an interrupted application.", "Use the same plan JSON supplied to matlas apply."],
  },
  reference: {
    group: "explore",
    summary: "Show the reference tree for configured or default architecture choices.",
    arguments: [],
    options: { ...architectureOptions, "--format": textFormat },
    examples: ["matlas reference", "matlas reference --format json"],
    notes: ["Read-only. Without .monoatlas/config.yaml, architecture flags preview the default template choices; this is not a configured-repository reference.",
      "With .monoatlas/config.yaml, reports the declared applications and units; unqualified architecture flags are rejected. Run matlas reference without override flags to read configured choices.",
      "To preview an existing application's state change, see matlas help plan configure-state.",
      "Use matlas decisions --format text to discover supported choices and extensions."],
  },
  decisions: {
    group: "explore",
    summary: "List supported architecture decisions, choices and optional extensions.",
    arguments: [],
    options: { "--schema": { description: "Print the selected architecture profile JSON Schema (always JSON)." },
      "--profile": { value: "PROFILE", description: "Schema profile: react-client, node-server or package; requires --schema (default: react-client)." },
      "--format": jsonFormat },
    examples: ["matlas decisions --format text", "matlas decisions --schema", "matlas decisions --schema --profile node-server"],
    notes: ["Read-only. Does not require repository configuration. --schema describes the complete selected profile declaration, including runtime HTTP options for node-server."],
  },
  rules: {
    group: "policy",
    summary: "Search registered MonoAtlas rules and project validations.",
    arguments: [],
    options: {
      "--search": { value: "QUERY", description: "Find an exact rule ID or match all case-insensitive terms across IDs, titles, categories, subcategories, kinds, families, subjects and tags." },
      "--limit": { value: "N", description: "Maximum entries per page, from 1 to 50 (default: 20)." },
      "--offset": { value: "N", description: "Number of matching rules to skip (default: 0)." },
      "--format": textFormat,
    },
    examples: ['matlas rules --search "testing unit"', "matlas rules --offset 20", "matlas rules --format json"],
    notes: ["Loads repository extensions when present. Use matlas inspect-rule <ID> for built-in rules or matlas inspect-rule --workspace ID for repository rules."],
  },
  "inspect-rule": {
    group: "policy",
    summary: "Show a registered MonoAtlas rule's configuration API and guidance.",
    usage: "<ID> [options] | --workspace ID [options] | --provider-rule ID [options]",
    arguments: [{ name: "<ID>", description: "Built-in MonoAtlas rule ID, e.g. BOUNDARY-016. Use matlas rules to find IDs." }],
    argumentForms: [
      { id: "builtin", summary: "Inspect a built-in MonoAtlas rule", usage: "<ID> [options]", requiredArguments: [0] },
      { id: "workspace", summary: "Inspect a rule declared by the repository", usage: "--workspace ID [options]", requiredOptions: ["--workspace"] },
      { id: "provider", summary: "Inspect an upstream ESLint rule", usage: "--provider-rule ID [options]", requiredOptions: ["--provider-rule"] },
    ],
    options: {
      "--workspace": { value: "ID", description: "Load .monoatlas/index.js and inspect a rule in the workspace registry." },
      "--provider-rule": { value: "ID", description: "Inspect an upstream ESLint provider rule, e.g. @typescript-eslint/unbound-method." },
      "--format": jsonFormat,
    },
    examples: ["matlas inspect-rule BOUNDARY-016", "matlas inspect-rule --workspace CUSTOM-101", "matlas inspect-rule --provider-rule @typescript-eslint/unbound-method", "matlas inspect-rule BOUNDARY-016 --format text"],
    notes: ["A positional ID reads static built-in metadata. Choose one lookup mode.",
      "Use inspect/options <path> for the resolved owner, scope, parameters and activation origins."],
  },
  tests: {
    group: "verify",
    summary: "Inspect the testing contract, run suites and verify evidence.",
    mutation: { effect: "operation", operations: {
      inspect: { effect: "read" }, discover: { effect: "execute", mayWrite: true },
      run: { effect: "execute", mayWrite: true }, verify: { effect: "read" },
      import: { effect: "write" }, schema: { effect: "read" }, example: { effect: "read" },
    } },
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
    examples: ["matlas tests inspect", "matlas tests run --suite repository-unit", "matlas help tests run"],
    notes: ["Testing requires the declared testingSystem and tooling.testing configuration. Schema and examples also work in an unconfigured repository."],
  },
  report: {
    group: "verify",
    summary: "Read a saved JSON report or select a field from it.",
    arguments: [{ name: "<file>", description: "JSON file, relative to the current directory or absolute." }],
    options: { "--format": { value: "json", description: "Output format (default: json)." } },
    examples: ["matlas report check.json", "matlas report check.json --select /diagnostics --limit 10"],
    notes: ["Reads JSON data from disk."],
  },
  help: {
    summary: "Show help for a command group, a command or a command topic.",
    arguments: [{ name: "[topic ...]", description: "Command group, command or output options. Omit for the main menu." }],
    usage: "[topic ...]",
    options: {},
    examples: ["matlas check --help", "matlas help tests run", "matlas inspect --help"],
    notes: ["Help works without repository configuration."],
  },
};

export function commandUsage(command: string): string {
  const definition = commandCatalog[command];
  const usage = definition.usage ?? [...definition.arguments.map(({ name }) => name), "[options]"].join(" ");
  return `matlas ${command} ${usage}`;
}

export async function commandNotes(command: string): Promise<string[]> {
  const notes = commandCatalog[command].notes;
  if (command !== "seed") return notes;
  const { seedRuntimeCatalog, CONSUMER_TYPESCRIPT_VERSION } = await import("@monoatlas/analyzer/architecture");
  const reactRuntime = seedRuntimeCatalog["react-vite"];
  return [...notes,
    `react-vite v${reactRuntime.version}: React ${reactRuntime.dependencies.react}, Vite ${reactRuntime.devDependencies.vite}, TypeScript ${CONSUMER_TYPESCRIPT_VERSION}, Playwright ${reactRuntime.devDependencies["@playwright/test"]}; Node ${reactRuntime.engines.node}. Feature paths are derived from the application root; browser journeys remain under its tests/e2e directory.`];
}
