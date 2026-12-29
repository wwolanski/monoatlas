# @monoatlas/analyzer

The analyzer resolves declared repository architecture, runs configured checks, and generates project seeds. Use the supported entry points listed in [package.json](package.json). The architecture and registry entry points are used by the desktop client. Repository analysis and workspace operations run in Node.js.

For development, see the [feature and layer guide](ARCHITECTURE.md).

## Package features

Use `flat` for packages without layers and `layered` for a single set of layers. Choose `feature-layered` to repeat the layer structure in each declared feature. The following example belongs under `packages.<id>`. The package owns its dependency and export policies. Each feature selects its own ports and adapters layout.

```yaml
architecture:
  extensions:
    package-policy: true
    source-lint: true
    public-imports: true
    ports-and-adapters: false
  decisions:
    layout: feature-layered
    facade: null
    portable: null
    ports-and-adapters-layout: null
    layers:
      domain: src/features/{feature}/domain
      application: src/features/{feature}/application
      infrastructure: src/features/{feature}/infrastructure
      ui: src/features/{feature}/ui
      composition: src/features/{feature}/composition
    source-entrypoints: [src/index.ts]
    allowed-dependencies: []
    contract: null
  features:
    orders:
      extensions: { ports-and-adapters: true }
      decisions: { portable: null, ports-and-adapters-layout: directional, public-entries: [browser.ts] }
    payments:
      extensions: { ports-and-adapters: true }
      decisions: { portable: null, ports-and-adapters-layout: flat }
    pricing:
      extensions: { ports-and-adapters: false }
      decisions: { portable: null, ports-and-adapters-layout: null }
```

For example, code in `orders` imports `payments/index.js` to use the payments API. Within `payments`, import the defining module directly. The optional `orders/browser.ts` entry keeps browser dependencies separate. It does not add an export to the package manifest.

| Rules | What the analyzer checks |
| --- | --- |
| STRUCTURE-011 through STRUCTURE-013 | Each declared feature provides `index.ts` and every listed additional entry. Other sources belong inside a configured layer. The feature directory must be declared. |
| BOUNDARY-070 through BOUNDARY-072 | Imports from outside a feature go through its entries. Feature code cannot import its own entries or depend on a package facade. |
| API-020 and API-021 | An entry has a named export and cannot directly re-export another owner's implementation. The checks use syntax and resolved edges. They do not expand arbitrary runtime or transitive exports. |
| STRUCTURE-009 and STRUCTURE-010 | Within enabled features, port and adapter filenames follow the respective `*-port.ts` and `*-adapter.ts` conventions. Directional layouts also distinguish `in` and `out` directories. |

## Operation contracts

A declaration selects the concrete file and the operation, dependency or policy to check. Use repository-relative paths, including inside application controls. A workspace-wide rule setting goes under `tooling.rules`. An application can supply its own list under `applications.<id>.rules`. That list replaces the repository entries for that application. A severity or enablement override without a new list retains the shared targets.

For example, the following declarations protect the search operation and the headless entry in one feature.

```yaml
tooling:
  rules:
    API-013:
      enabled: true
      severity: null
      exceptions: []
      options:
        entries:
          - file: client/src/features/orders/application/search.ts
            implementation: search
            operation: send
    BOUNDARY-067:
      enabled: true
      severity: null
      exceptions: []
      options:
        entries:
          - file: client/src/features/orders/application/queries.ts
            host: node
```

All four control fields are required for an object control. Omitting the list leaves this source check inactive. Setting `enabled: false` keeps the declaration visible. Exceptions are repository-relative path globs and apply to one rule. Use `matlas inspect-rule API-013` for the public schema and `matlas inspect client/src/features/orders/application/search.ts` for the owner and selected contracts. Inspection is read-only. Run `matlas check --checks-only --format json --full` for the observed findings, `unknown` reasons and execution records. Check a specific owner with `--owner`, or include dependent owners with `--affected PATH`.

### Source declarations

Each row describes **one** object in `options.entries`. Add a required `file` to the fields in the table. The file names the implementation, dispatcher, view, tool or other source to inspect. Symbol references point to declarations. Paths are exact, and an empty or missing source cannot establish a passing check.

| Rule | Other entry fields | Recognition and limits |
| --- | --- | --- |
| API-013 | `implementation`, `operation` | Select a named variable assigned a function with an explicit cancellable signature and the downstream operation name. Checks a missing signal parameter or a dropped signal at the corresponding argument. Combining signals is allowed. Runtime cancellation, listener disposal and user transitions require execution tests. |
| API-014 | `adapter`, optionally `operation` and `readers` | Select a named function, or a method on a returned adapter object. Check direct or awaited response reads returned as a typed result. Additional reader names can designate other I/O. Returning unknown, a void path or a parsed result is permitted. Parser correctness needs separate tests. |
| API-016 | `adapter`, `port` | Compare the methods on statically visible returned values with the selected port, including direct returns and object spreads. Unresolved or dynamic shapes require inspection. This does not verify method binding. |
| API-017 | `requestFile`, `requestType`, `dispatcher`, optionally `handlerMap` | Compare a closed union of literal operation keys with a switch or a static handler map. A default branch cannot establish exhaustive handling. |
| API-018 | `requestFile`, `requestType`, `dispatcher`, `operation`, `expectedDecoder` | Declare entries for commands with a required payload. Compare the selected parser on the operation branch with its declared decoder. Leave payload-free commands out. |
| API-019 | `variant`, `channel`, `bridgeExport`, `handlerFile`, `dispatcher` | Pair the bridge and handler for each build variant. Compare exposed methods on a channel with the registered dispatcher. Dynamic forwarding can leave an operation unresolved. |
| BOUNDARY-064 | `hostOperations` | List protected type references, each with `file`, `type` and `methods`. The UI check targets calls through the referenced type. Importing a DTO or invoking a feature callback is allowed. |
| BOUNDARY-065 | `layer`, `transportErrors` | Name the domain or application layer and list transport error references with `file`, `symbol` and `kind` (`constructor` or `factory`). Symbol identity follows imports and re-exports. |
| BOUNDARY-066 | `role: composition`, `businessStorage`, optionally `allowedStorage` | List storage operations with `file`, `type`, `methods` or a module reference with `module`, `resource`, `methods`. Allow readiness checks individually. |
| BOUNDARY-067 | `host` | Choose `node` or `browser`. A breadth-first walk through static value imports and re-exports returns a shortest stylesheet path. Type-only edges are excluded. Dynamic imports require separate evidence. |
| BOUNDARY-068 | `keys`, `writer` | List exact managed keys and the designated writer file. The pilot checks global localStorage writes. A computed key can leave membership unknown. |
| BOUNDARY-069 | `applicationRoot`, `applicationEntrypoints`, optionally `artifact` | Declare the application source root and exact approved entry files for the tool. Use an empty list to close access. Resolves relative and aliased imports. |
| PLACEMENT-004 | `expectedLayer`, `policies`, optionally `layers` | For each named literal map specify `name`, `operations` and `decisions`. The definition belongs to the assigned domain or application layer. Layer paths can supply role information for custom layouts. |
| PLACEMENT-005 | `mutations`, `operations` | List the mutating calls and eligible business follow-ups. The heuristic looks for a result variable used in arguments or control flow in the same function. Keep presentation and cache updates outside those lists. |
| QUALITY-003 | `rules` | List ESLint rule IDs or TypeScript directives such as `@ts-expect-error`. A local comment or inline reason suffices. The check neither evaluates the reason nor establishes whether the provider honored the directive. |

### Other declarations

- API-015 checks the public export keys of a package with package policy and an entrypoint catalog. Report missing contract entries on the supplying manifest. Private imports remain subject to BOUNDARY-017.
- TOOLING-013 checks that each anchor name is defined once per loaded YAML document.
- TOOLING-014 reports a local v4 choice whose deletion would leave an equivalent declaration inherited from a template.
- TOOLING-015 reports YAML aliases that share v4 architecture choices. Use a profile or owner template for the shared selection.
- TEST-037 checks active source roots declared by managed testing owners. TEST-009 and TEST-026 use the test-root inventory, including recognized test APIs outside suite globs. Runner discovery remains separate evidence.
- SCHEDULE-003 and SCHEDULE-007 recognize recurring callbacks with a stored handle and paired cleanup in a lifecycle hook or returned disposer. One-shot delays and unpaired timers are excluded. These facts alone cannot establish job identity or timing.
- IMPORT-002 uses the owner’s source scope. Exclude generated output by its actual path. Keep directional `ports/out` and `adapters/out` inside the source scan. TYPESCRIPT-003 checks nested assertions in TypeScript across client, package and Node profiles.

### Testing source roots

Paths under a testing owner use the owner’s workspace as their base. A source root accepts either a file or a directory unless an explicit kind is assigned. Use the exact same path in each optional field. Each variant name must exist in a suite of that owner.

```yaml
owner: technical:engine
management: managed
reason: null
testRoot: tests
sourceRoots: [src, entry.mjs, generated/contracts]
sourceRootKinds:
  src: directory
  entry.mjs: file
  generated/contracts: directory
sourceRootVariants:
  entry.mjs: [desktop]
generatedSourceRoots: [generated/contracts]
```

A missing ordinary root triggers TEST-037. Static inspection cannot establish whether a generator has run. It records an absent generated root as `unknown`. Once the path exists, the regular kind check applies. Neither step runs the generator.

## Test resources

Read the selected suite policy from the resolved testing system. The following
Node example applies a measured host budget before starting a runner.

```js
import { readTestBudgetInputs, resolveTestBudget } from "@monoatlas/analyzer/testing";

const decision = resolveTestBudget({
  maxWorkers: 4, maxConcurrency: 2,
  budget: { reserveCpu: 1, reserveMiB: 2048, workerMiB: 1536 },
}, readTestBudgetInputs());
for (const warning of decision.warnings) console.warn(warning);
if (decision.status === "over-budget") throw new Error("Insufficient memory for one worker");
console.log(decision.maxWorkers, decision.sources);
```

The example values require calibration for each workload. Use
`validateTestBudgetAllocations` before parallel commands sharing the same host.
Inspect the actual run with `inspectTestingSystem({ root, filename })`. Each
matching suite has its own variants, gates, budget estimate and recorded
observations. The versioned architecture schema and migration proposal are
available through `@monoatlas/analyzer/architecture`.

## UI style and presentation policies

UI checks are opt-in decisions on a React client or an explicitly enabled
portable UI package. A rule control alone does not activate a decision. See the
[architecture guide](../../docs/CURRENT_STATE/architecture.md#ui-presentation-and-style-decisions)
for a complete style decision and owner paths, and the
[rule guide](../../docs/CURRENT_STATE/rules.md#ui-presentation-and-style-requirements)
for the individual IDs and recognition limits. Use `matlas inspect <path>` and
`matlas inspect-rule STYLE-007` to inspect configuration, and
`matlas check --format json --full` to review findings and execution coverage.
Dynamic or unresolved facts can remain unknown; a clean finding list is not a
browser or complete coverage guarantee.
