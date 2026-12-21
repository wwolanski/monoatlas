# Working on the MonoAtlas analyzer

Start with the responsibility in `src/features/`, then choose the layer. The
[package root](src/index.ts) and [subpath facades](src/public) select named
exports from feature contracts. CLI, browser and server callers use the
[manifest](package.json) exports, which resolve to the emitted files in
`dist/`. Internal source uses `#src/features/…` and runtime file extensions
(`.js` for a TypeScript module and `.mjs` for an MTS module).

## Where a change belongs

| Feature | Responsibility | Start here |
| --- | --- | --- |
| [analysis](src/features/analysis) | Select stages, run checks and tools, collect execution evidence | [Workspace use case](src/features/analysis/application/analyze-workspace.ts) |
| [architecture](src/features/architecture) | Define decisions, owners, roles, scopes and effects | [Decision catalog](src/features/architecture/domain/decision-catalog.json) |
| [changes](src/features/changes) | Compare designs and plan, validate, apply or recover repository changes | [Planner](src/features/changes/application/plan-repository-change.ts) |
| [configuration](src/features/configuration) | Read and validate declared settings | [Config resolver](src/features/configuration/domain/resolve-config.ts) |
| [diagnostics](src/features/diagnostics) | Normalize and deduplicate findings | [Diagnostic model](src/features/diagnostics/domain/diagnostic.ts) |
| [inspection](src/features/inspection) | Explain paths, controls, review results and symbol context | [Path inspection](src/features/inspection/application/inspect-repository-path.ts) |
| [repository](src/features/repository) | Observe files, workspaces, packages and imports for multiple use cases | [Workspace inventory](src/features/repository/infrastructure/observation/workspace-inventory.ts) |
| [rules](src/features/rules) | Define requirements, applications, controls and exceptions | [Rule registry](src/features/rules/domain/registry) |
| [seed](src/features/seed) | Plan and render new projects and workspaces | [Seed plan](src/features/seed/application/seed-plan.ts) |
| [testing](src/features/testing) | Discover and run suites, store evidence and verify gates | [Testing use cases](src/features/testing/application/use-cases.ts) |

## Layers and dependencies

Create layers when a feature needs them. For example, diagnostics currently
needs only its domain. Analysis uses the full structure.

```text
src/
├── index.ts
├── features/
│   └── analysis/
│       ├── index.ts
│       ├── run-events.ts
│       ├── domain/
│       ├── application/
│       │   ├── ports/in/
│       │   └── ports/out/
│       ├── infrastructure/
│       │   ├── adapters/in/
│       │   └── adapters/out/
│       └── composition/
└── public/
```

- **Domain** defines contracts and evaluates recognized facts. Local imports can only target domain modules.
- **Application** orchestrates use cases and owns the ports. An inbound port exposes an operation. An outbound port describes the capabilities that operation needs. Pass functions or small objects into a use case. Keep the two directions independent. Connect the ports in the use case. Keep Node and concrete tools outside both inner layers.
- **Infrastructure** translates external input and implements capabilities. Name concrete adapters `*-adapter.ts` and their ports `*-port.ts`. Put supporting parsers and tool helpers in their own infrastructure directories. Shared repository observations live in `repository`, while a tool or renderer used by a single feature stays in that feature.
- **Composition** chooses implementations and connects them to use cases. Keep browser-reachable composition free of Node dependencies, including transitive ones.
- **Public** re-exports supported symbols and declares their types. Keep access to these facades at the package boundary.

### Choosing a feature entry

Within a feature, import the defining module directly. For a different feature,
select its `index.js` or a named contract in the [entry matrix](../../.monoatlas/rules/architecture/feature-entries.js).
For example, rules imports `normalizePath` from `#src/features/configuration/paths.js`.
This contract exposes only lexical path normalization. Importing the complete
configuration resolver here would introduce a cycle through rule controls.

Each feature owns exactly one `index.ts`. Restrict additional entries to a
layer, host or adapter boundary. List additional filenames in `architecture.features.<feature>.decisions.public-entries` in [packages.yaml](../../.monoatlas/config/packages.yaml). Declare the importing layers and owners
(including outbound adapter groups) or package facades in the matrix.
A browser entry must have a browser-safe runtime closure. Each binding must
also satisfy the owner and layer rules at its defining module, including
type-only imports. Use explicit named re-exports directly from that module.
Keep the ESLint config adapter isolated behind `analysis/eslint-config.ts`
because importing it reads the consumer's working directory. Inspection uses
executor descriptors, while the actual analysis implementation is lazy.

Run the [entry graph tests](../../tests/integration/analyzer-entries.integration.test.js)
after building both packages. They compare source and emitted edges, check
runtime cycles and exercise all declared browser entries. The workspace
checks SELF-028 through SELF-031 cover missing roots, implementation bypasses,
self-imports and restricted audiences.

### Follow one provider request

The [worker composition](src/features/analysis/composition/workspace-provider-worker.ts)
passes a configured [run operation](src/features/analysis/application/run-provider.ts)
to the [Node IPC adapter](src/features/analysis/infrastructure/adapters/in/provider-worker-adapter.ts).
The adapter reads the message and sends back the result. The application maps
the provider ID to an injected function. The [workspace provider list](src/features/analysis/application/ports/out/workspace-providers-port.ts)
defines the ordinary analysis operations. Worker composition loads the selected
implementation lazily. [Local execution](src/features/analysis/composition/workspace-analysis.ts)
uses the same dispatch with functions already available in the process.

When adding a provider, test selection with a fake function, implement the
external integration in the owning outbound adapter, and wire both execution
paths. Keep tool-specific facts in the adapter and the requirement in the domain.

## Follow a repository check

The public asynchronous entrypoint loads the Node composition lazily. Its
[`analyzeRepository`](src/features/analysis/composition/analysis.ts) lifecycle
calls [`loadRepository`](src/features/analysis/application/analyze-repository.ts)
to resolve and validate configuration, then
[`prepareRepositoryWorkspace`](src/features/analysis/composition/workspace-analysis.ts)
builds the workspace context. The application prepares a plan in
[`prepareWorkspacePlan`](src/features/analysis/application/workspace-plan.ts):
[`observeWorkspace`](src/features/analysis/application/observe-workspace.ts)
collects repository facts and scope, and the planner turns those observations
into a read or write plan. Planning does not run code checks or write source
files.

[`executeWorkspace`](src/features/analysis/application/analyze-workspace.ts)
handles a write plan by running the lint fix once, creating a fresh resolver
context, and preparing the ordinary read plan again without `--fix`.
An interrupted write returns an unsuccessful report with unknown freshness and
the possible-write limitation. Read plans go through
[`executeReadPlan`](src/features/analysis/application/execute-workspace.ts),
which runs selected checks and extensions and retains their results.
[`finalizeWorkspace`](src/features/analysis/application/finalize-workspace.ts)
assembles those results, checks whether the observed inputs stayed current,
computes the public report and its evidence fingerprint, and records the
completed report.
The existing run and work machines still own lifecycle transitions,
cancellation, scheduling and cleanup around these operations.

Keep repository observations separate from execution evidence. Inventory,
scope, graph and fingerprints describe what was seen. Execution records
describe which executor was selected, its owner and paths, and whether it
completed, failed, was disabled, or was not selected. A discovered testing
declaration or static test convention finding does not establish that a test
suite ran; runner execution is a separate testing operation.

## Keeping the boundaries checked

The [owner matrix](../../.monoatlas/rules/architecture/analyzer-layers.js)
declares allowed features, adapter groups and same-layer dependencies.
Register each new feature, layer owner or outbound adapter group there.
[Package policy](../../.monoatlas/config/packages.yaml) uses
`src/features/{feature}/<layer>` for the analyzer's `feature-layered` layout.
The placeholder matches a single declared feature directory. Each feature
needs an `index.ts` with a named export. Public entries can forward symbols
from that feature. Import another feature through one of its declared entries.

Analysis, inspection and testing enable directional ports and adapters.
For example, the [inspection port](src/features/inspection/application/ports/out/types/inspection-port.ts)
describes the operations provided by the outbound adapters. The local
owner matrix adds checks for allowed peers, adapter groups and environments.

For a new package choose **Feature layered** or use
`packageLayerDefaults(true)` with `layout: feature-layered`. The package
owns public entrypoints and dependencies. A package feature configures its
own ports within the layer templates. For example, the following section
belongs under `packages.<id>.architecture` alongside the complete
`extensions` and `decisions` declarations.

```yaml
features:
  orders:
    extensions: { ports-and-adapters: true }
    decisions: { ports-and-adapters-layout: directional }
  pricing:
    extensions: { ports-and-adapters: false }
    decisions: { ports-and-adapters-layout: null }
```

The equivalent `add-package` policy uses `features.orders.portsAndAdapters`
and `features.orders.portsAndAdaptersLayout`. Use a package scope with
`packageId` and `feature` for a `configure-ports-and-adapters` change.
A package with one set of concrete layer paths configures the extension at
package level and omits `feature` from the request.

Mirror local tests under `tests/src/features/<feature>/<layer>/`. Put
cross-feature and public behavior in `tests/integration/`. Run
`npm run check:monoatlas` and `npm run check` from the repository root.
When moving an executor, check registry file references, worker URLs, the
reviewed dynamic loads and the installed consumer as well as static imports.

## Package migration checks

Run `npm ci` and `npm run build:packages` before using the workspace CLI.
The compiler emits both packages from a clean staging directory. TypeScript
checks cover package sources, tests and helpers. The executable launcher in
`packages/cli/bin` has its own checked JavaScript project. The
[package project tests](../../tests/scripts/package-migration.unit.test.js)
guard against untyped implementations and handwritten declaration shadows.
The build generates the validator declaration. Negative ESLint fixture
projects have their own intentionally invalid inputs.

Use `npm test -- command-selection.unit.test.ts` to verify stage and command selection
against the recorded baseline. For installed-package changes, run
`npm run check:distribution`. It verifies export branches, declaration
consumers, runtime assets and browser imports using the same two tarballs.

## Internal imports and forwarded exports

Use `matlas inspect-rule API-024` to see the requirement, its executor and
the entrypoint settings. Configure each rule separately in `tooling.rules`.

| Rule | Recognized syntax |
| --- | --- |
| API-022 | Namespace imports, including `import type * as Types`, from workspace modules |
| API-023 | Renamed named imports, including declaration-level and inline type imports |
| API-024 | Internal files forwarding an imported value via top-level constants or a static namespace member |

API-022 and API-023 use resolved paths and workspace package ownership.
External packages such as `zod` are allowed. For a name collision, restrict the
exception to the file that needs both names. The other rules still apply.

```yaml
tooling:
  rules:
    API-023:
      enabled: true
      severity: error
      options: {}
      exceptions: [server/src/modules/library/register-http.ts]
```

For example, `export const copy = ns.foo` in a composition file preserves
the imported value. API-024 identifies the forwarding file, symbol and source.
API-005 handles direct forwarding, including `import { foo } …; export { foo }`.
At a designated entry, API-002 checks for a forwarding layer and API-001
checks whether the final owner is private infrastructure. These checks work
even when the two import policies are disabled.

The identity analysis follows named and default imports, constant chains,
static namespace properties, literal keys and simple namespace destructuring.
Calls do not preserve identity. The public surface analysis tracks calls,
properties and explicit signatures separately, using the same resolved paths.

### Private infrastructure and public operations

API-001 follows a public export across resolved local modules, including
transparent calls that pass each argument in order and return the result.
It recognizes ordinary and async functions, spread parameters, a single
result constant, static object members, simple spreads, Object.freeze,
binding a receiver, new instances and selected factories. Returning an
injected adapter unchanged or exposing a direct method reference still
couples consumers to that implementation. A public type alias, parameter,
result or interface member can expose the same dependency through a type
import, typeof, Parameters or ReturnType.

API-025 applies to public operations owned by Composition in a layered
architecture. It looks for at least two direct infrastructure calls driven
by input data or a condition on that data. It considers awaited, returned
and standalone calls. A call to an Application operation with supplied
dependencies is ordinary composition. Neither rule requires the optional
ports-and-adapters extension. Use the owner's application contracts and
selected port layout when the capability is a use case.

```ts
// API-001 when load is a private infrastructure implementation
export const loadFont = (request: Request) => load(request);

// API-025 when both calls resolve to private infrastructure
export async function publish(request: Request) {
  await load(request.font);
  await save(request);
}

// Composition can export a configured operation or group several of them
export const annotations = { publish: createPublishUseCase({ load, save }) };
```

Pure calculations may belong to Domain or a presentation model. Keep
technical details private. A use case may delegate one operation to an
injected port without adding validation or other work. Binding a separate
dependency to a free function partially applies it. A generic projection
of that bound function's type can describe the remaining call signature.

These are static checks. A property chosen at runtime, competing export
routes or a cycle can leave the origin unknown. Arbitrary transformations,
inferred types, mutations, callbacks and runtime wiring are outside this
proof. A configuration value can resemble business input. Check technical
initialization and lifecycle operations against the declared owner before
changing them. Use `matlas inspect-rule API-001` and
`matlas inspect-rule API-025` for activation and repair guidance.
