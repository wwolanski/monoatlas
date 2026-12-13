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
| [changes](src/features/changes) | Compare designs and plan, validate, apply or recover repository changes | [Planner](src/features/changes/application/plan-repository-change.js) |
| [configuration](src/features/configuration) | Read and validate declared settings | [Config resolver](src/features/configuration/domain/resolve-config.ts) |
| [diagnostics](src/features/diagnostics) | Normalize and deduplicate findings | [Diagnostic model](src/features/diagnostics/domain/diagnostic.ts) |
| [inspection](src/features/inspection) | Explain paths, controls, review results and symbol context | [Path inspection](src/features/inspection/application/inspect-repository-path.js) |
| [repository](src/features/repository) | Observe files, workspaces, packages and imports for multiple use cases | [Workspace inventory](src/features/repository/infrastructure/adapters/out/workspace-inventory.js) |
| [rules](src/features/rules) | Define requirements, applications, controls and exceptions | [Rule registry](src/features/rules/domain/registry) |
| [seed](src/features/seed) | Plan and render new projects and workspaces | [Seed plan](src/features/seed/application/seed-plan.js) |
| [testing](src/features/testing) | Discover and run suites, store evidence and verify gates | [Testing use cases](src/features/testing/application/use-cases.js) |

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
- **Application** orchestrates use cases and owns the ports. An inbound port exposes an operation. An outbound port describes the capabilities that operation needs. Pass functions or small objects into a use case. Inbound ports can depend on outbound ports. Outbound ports cannot depend on inbound ports. Keep Node and concrete tools outside both inner layers.
- **Infrastructure** translates external input and implements capabilities. Inbound and outbound adapters are independent. Shared repository observations live in `repository`, while a tool or renderer used by a single feature stays in that feature.
- **Composition** chooses implementations and connects them to use cases. Keep browser-reachable composition free of Node dependencies, including transitive ones.
- **Public** re-exports supported symbols and declares their types. Keep access to these facades at the package boundary.

### Choosing a feature entry

Within a feature, import the defining module directly. For a different feature,
select its `index.js` or a named contract in the [entry matrix](../../.monoatlas/rules/architecture/feature-entries.js).
For example, rules imports `normalizePath` from `#src/features/configuration/paths.js`.
This contract exposes only lexical path normalization. Importing the complete
configuration resolver here would introduce a cycle through rule controls.

Each feature owns exactly one `index.ts`. Restrict additional entries to a
layer, host or adapter boundary. Declare the importing layers and owners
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

To audit the original 769 cross-feature import sites, run
`node scripts/baselines/analyzer-feature-imports.mjs <checkout-at-bd101972>`
from the repository root. The JSON report pairs each original target and
layer with the current entry, usage, environment and verification test.

### Follow one provider request

The [worker composition](src/features/analysis/composition/workspace-provider-worker.ts)
passes a configured [run operation](src/features/analysis/application/ports/in/run-provider.ts)
to the [Node IPC adapter](src/features/analysis/infrastructure/adapters/in/provider-worker.js).
The adapter reads the message and sends back the result. The application maps
the provider ID to an injected function. The [workspace provider list](src/features/analysis/application/ports/out/workspace-providers.ts)
defines the ordinary analysis operations. Worker composition loads the selected
implementation lazily. [Local execution](src/features/analysis/composition/workspace-analysis.js)
uses the same dispatch with functions already available in the process.

When adding a provider, test selection with a fake function, implement the
external integration in the owning outbound adapter, and wire both execution
paths. Keep tool-specific facts in the adapter and the requirement in the domain.

## Keeping the boundaries checked

The [owner matrix](../../.monoatlas/rules/architecture/analyzer-layers.js)
declares allowed features, adapter groups and same-layer dependencies.
Register each new feature, layer owner or outbound adapter group there.
[Package policy](../../.monoatlas/config/packages.yaml) uses
`src/features/{feature}/<layer>` for this package. In an explicit layered
layout, `{feature}` matches exactly one directory between fixed path segments.
Inspection returns the concrete boundary. Package rule applications group
all matching roots for one role and exclude nested packages.

The package declares its features in `architecture.features`. Inspection
also opts into the shared directional contract. Its
[observation ports](src/features/inspection/application/ports/out/inspection-port.js)
describe the capabilities provided by the outbound adapters. The local
owner matrix continues to enforce feature placement and direction across
the whole analyzer. Enable the shared checks per feature as its exported
adapter contracts and recursive filenames satisfy the public rules.

For a new package use the **Feature-first** choice or generate
`packageLayerDefaults(true)` and set `layout` to `layered`. The package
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
checks include the migrated tests. The checked launcher remains in
`packages/cli/bin`. The [migration inventory](../../scripts/baselines/package-migration.json)
records the remaining JavaScript and authored declaration files by owner.
When converting a module, remove its inventory entry and the matching
declaration together. Step 6 ends when that inventory is empty.

Use `npm run check:analysis-inventory` to verify stage and command selection
against the recorded baseline. For installed-package changes, run
`npm run check:distribution`. It verifies export branches, declaration
consumers, runtime assets and browser imports using the same two tarballs.
