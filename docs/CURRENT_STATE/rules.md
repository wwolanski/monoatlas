# Rules and Policies

MonoAtlas separates the meaning of a requirement from where it applies, how it is checked, and whether evidence was collected. For repository structure, see [Architecture](architecture.md). For command and configuration details, see [Usage](usage.md). For test evidence expectations, see [Testing](testing.md).

## Rule identity

Each public registry entry with `kind: rule` represents one independently testable and repairable requirement. Its ID, summary, reason, and repair direction keep a stable meaning. If two obligations can be violated or fixed independently, give them separate IDs, even when one adapter or AST traversal detects both.

`TYPECHECK-001` is the sole `project-validation` entry. It delegates project validation to the configured type-checking tool.

A registry definition describes the public contract, including its family, subject, certainty, capability where applicable, default severity, configuration schema, architecture associations, and executor metadata. Registry validation checks that declarations are complete and internally consistent.

## Application and execution

A declared architecture effect can establish when a requirement applies and provide its evaluation parameters. The rule ID continues to identify the same obligation across applications. Shared policy resolvers produce the same result for CLI and web consumers.

The analyzer selects stages according to the command and resolved configuration. An executor identifies the provider, integration, and provider-side check. An adapter recognizes facts from source or provider output and maps only supported findings to public IDs. A domain evaluator judges the requirement against the recognized facts and declared context.

The rule library reads `possibleWorkspaces` from `getRuleGuide()`. Each registered check identifies the architecture element it inspects. The element defines which workspace profiles can own it in [architecture-elements.ts](../../packages/analyzer/src/features/architecture/domain/architecture-elements.ts). For example, schema, access and authentication checks on an HTTP operation inherit the same ownership even when their activation conditions differ.

The guide combines the possible owners across all checks for a rule. The planner uses the same ownership check before selecting a worker. Repository-only checks have an empty workspace list. Adding a rule to an existing handler requires no Library configuration. A new handler must identify its element so that the registry tests can verify coverage. Use repository inspection and execution records to check activation and coverage for a particular project.

The analyzer reports application and execution independently.

- Application or activation determines whether a requirement is relevant in a declared context.
- `enabled` and severity control whether an applicable rule is checked and the consequence of a finding.
- Exceptions exclude configured paths from a rule's findings.
- Executor availability and command selection determine whether the check can run.
- Execution records and coverage report what actually ran and what evidence it produced.

For the testing-system static policy, follow `TEST-050` from its requirement
through the collected evidence.

1. The [testing-system rule registry](../../packages/analyzer/src/features/rules/domain/registry/tests/testing-system.ts)
   declares concurrent fake-timer installation and restoration as the requirement
   and identifies `(monoatlas, native, testing-static-policy)` as its executor.
   `TEST-051` covers process-wide global mutations and `TEST-052` covers
   `process.chdir()` in concurrent tests.
2. [`resolveVitestPolicyRuleApplications`](../../packages/analyzer/src/features/rules/composition/vitest-policy-rule-applications.ts)
   projects the applicable v3 policy and the declared suite selectors into
   owner-qualified applications. Rule controls and exceptions remain part of
   each application.
3. The [registry selector](../../packages/analyzer/src/features/rules/domain/registry/executor-selectors.ts)
   supplies every rule assigned to the executor identity. The
   [stage declaration](../../packages/analyzer/src/features/analysis/application/stages.ts)
   owns its command selection and availability.
   [Control coverage](../../packages/analyzer/src/features/inspection/composition/control-coverage.ts)
   uses the same declarations for inspection.
4. [`compileAnalysisEvidence`](../../packages/analyzer/src/features/analysis/composition/evidence-obligations.ts)
   derives obligations and [bindings](../../packages/analyzer/src/features/analysis/composition/evidence-bindings.ts)
   to the selected `testing-static` work. The
   [testing-system inspection](../../packages/analyzer/src/features/testing/infrastructure/repository/testing-system.ts)
   and [execution policy evaluator](../../packages/analyzer/src/features/testing/infrastructure/repository/test-execution-policy.ts)
   recognize supported syntax in the declared test files and assess the policy.
5. The analysis report exposes static testing details under `testing` and
   per-rule records under `execution.records`. Each record describes the
   executor, owner, paths, coverage and outcome. The
   [evidence reducer](../../packages/analyzer/src/features/analysis/domain/evidence-reduction.ts)
   attaches observations to their planned requirements for run observers.
   Runner execution has its own testing operations and evidence.

Setting `tooling.rules.TEST-050.enabled` to `false` disables the global rule
control. An application may override it in its own `rules`. Analysis retains
an execution record with `disabled` status and unknown coverage. An exception
removes matching file paths from the active scope. Inspect the resolved control,
selected owner and record scope together when diagnosing a missing finding.

The current `VITEST-016` behavior also illustrates why command selection and
actual records are separate. With a selected Vitest policy, `check --checks-only`
selects the native Oxlint executor and excludes the ESLint-plugin executors.
`check --eslint-only` reverses that selection. The static testing-system path
currently returns records from both integrations in the former command and no
static `VITEST-016` records in the latter. The installed-consumer checks in
[testing-system-v3.mjs](../../scripts/acceptance/fixtures/testing-system-v3.mjs)
exercise this existing behavior alongside the selection assertions in
[analysis-evidence.unit.test.ts](../../packages/analyzer/tests/src/features/analysis/composition/analysis-evidence.unit.test.ts).

Verify a pass using the execution record and its scope. Record provider errors, timeouts, cancellation, and invalid output as execution failures. Inspection describes policy and coverage through read-only operations.

## Reading coverage across owners

For typed lint, each file first uses matching projects from `tooling.typescript.projects` in its owner. Projects listed only under `tooling.tools.typecheck.projects` can cover files outside that selection. Multiple matches at the same priority leave the project unresolved. The analyzer never borrows a sibling owner's program.

A guide target describes a potential subject and its recognition limits. Check the resolved application for the selected workspace and module, then match the executor, paths and coverage in the report. An observed subset tells you only about those files. In particular a clean diagnostic list can accompany a missing project, a disabled provider, an unresolved import or an excluded command. Preserve those distinctions when aggregating results. Two units with the same local name can have different decisions.

Use `node scripts/baselines/rule-coverage.mjs analysis.json` on a saved JSON report from the same package revision to compare guide targets with observations. Pass `--json` for the individual records, controls and inspection data. The optional design appendix supplies the original comparison columns. This audit reads the report offline.

### Static recognition

- Public entry checks follow statically resolved exports and local imports forwarded as exports. API-001 protects private infrastructure independently of the ports layout. BOUNDARY-008 checks the infrastructure boundary of the public API when applicable. Move the public contract to the owning domain or application layer and wire its implementation in composition. A renamed export still points to that definition. A cycle or ambiguous star chain can prevent proof. Dynamic construction of an exported object does not establish its provenance.
- API-002 checks pass-through exports at a module entry. A distribution facade can forward its feature entries. BOUNDARY-070 catches a facade that bypasses a feature entry, while `policy.facade.directEntries` activates BOUNDARY-073 for forwarding between peer distribution facades.
- API-003 checks star forwarding and API-020 checks for a named export. Both can apply to the same entry. For distribution facades, `policy.facade.explicitExports` selects API-003 and `policy.facade.stableNames` selects API-004. A layered SDK can require an explicit list and still permit external aliases by setting the first flag to true and the second to false. Feature entries retain their own requirements.
- API-005 checks direct re-exports and statically imported names exported later from a file outside the designated entries. The source can be another file in the same feature. It also checks default exports of imported identifiers.
- QUALITY-001 includes production files in directories named `testing` when the workspace inventory distinguishes test-only files. Standalone directory scans without that classification skip `testing` directories.
- API-022 and API-023 check namespace imports and renamed bindings from workspace-owned internal modules, including designated entries. They require a statically recognized import and preserve the imported symbol's name. API-023 permits required local names for default exports, reserved words and export names that cannot be local bindings. Quoting an otherwise valid identifier does not exempt it. These rules do not infer dependencies created through computed runtime loading.
- API-024 checks indirect re-exports from non-public files, including forwarding through a constant or namespace member. Designated entries and declared package facades remain public forwarding points. It is separate from API-005, which checks direct internal re-exports and imported bindings exported later.
- Package shared boundaries use the package-relative paths in `architecture.decisions.shared-layers`. The four fields are `shared`, `ui`, `transport` and `composition`. Use null for a role the package does not have. Shared code cannot import a feature (BOUNDARY-019) or application composition (BOUNDARY-020). A feature cannot import application composition (BOUNDARY-021). Core and pure shared code cannot import shared UI (BOUNDARY-022) or shared transport (BOUNDARY-023). BOUNDARY-023 also covers UI callers. Layer-dependent checks in auto layouts require observed layer directories.
- BOUNDARY-024 checks whether a recognized library import has an active integration at the importing production file. A flat or auto package's `sourceRoots` limits the selection to those directories. For example, selecting XState in `lib` still leaves an import in the same package's `other/work.ts` unselected. Test files, workspace tooling entries and files owned by another workspace fall outside this check for that package. BOUNDARY-025 separately evaluates allowed import roles. If a selected source root lacks a declared role, role coverage remains unknown.
- ENV-001 checks the declaration of a secret in `browserExports` once for the named browser application. ENV-002 checks direct static `import.meta.env` reads in the client and package files reachable via browser value imports. Evaluation uses the consuming client’s declarations. A type-only edge supplies no browser runtime reachability. Node-only usage supplies no evidence about the browser. Computed keys and runtime indirection can escape static recognition.

### Empty server scopes and storage evidence

For server modules, API-010 selects inbound adapter signatures and
BOUNDARY-041 selects API and storage infrastructure. When a complete
observation finds no eligible source in one of these scopes, its execution
record explains the `not-applicable` result. Incomplete selection, an excluded
boundary or an observation error can leave the result `unknown`. Disabled
rules and path exceptions keep their own statuses. Independent unknown facts
remain in the report.

To record intended storage before implementation, use `planned-storage:
postgres` or `planned-storage: memory` in the server module's decisions.
This records intent without activating SERVER-003. Replace it with `storage`
when enforcement should begin. Existing `storage` declarations remain active.

For a custom composition factory, add a `storage-binding` alongside `storage`.
Paths are relative to the module. For example, the following decisions name
a factory in the composition layer and one adapter in infrastructure.

```yaml
storage: postgres
storage-binding:
  composition: { file: composition/store.ts, export: bindStore }
  adapters:
    postgres: { file: infrastructure/adapters/postgres.ts, export: createStore }
```

The declared mapping identifies the engine. The checker separately verifies
that a named composition function directly returns the imported adapter
call as its only statement. Use named function exports and a relative
value import that includes the adapter file extension. A local alias is
allowed. A recognized different engine violates
SERVER-003. Missing, ambiguous or dynamic bindings remain unknown. The
check does not verify the actual database connection. Generated compositions
retain their existing recognition when no custom binding is declared.

## Production source checks in Oxlint

`matlas lint` and `matlas check` run these native checks by default as warnings in eligible production sources of the selected client, server and packages with source lint enabled. The owner inventory excludes tests, tooling configuration, declarations and ignored files. A production module named `testing` remains eligible. No consumer Oxlint configuration is needed. The existing `--fix` path does not apply repairs for these IDs.

| IDs | Recognition and review |
|---|---|
| IMPORT-003 | With `verbatimModuleSyntax` enabled, inline type-only bindings can leave a runtime import. Prefer a declaration-level type import. The graph independently records what the compiler keeps. Another value import can still initialize the same module. |
| API-026 | Directly exported mutable variable declarations. Mutations of a constant object's fields and later export lists are outside this check. |
| QUALITY-004…006 | Lost error causes in recognized wrappers, discarded error constructions, and missing returns in recognized array callbacks. Check the target runtime, custom constructors and receiver type. Keep internal causes private when reporting public errors. |
| QUALITY-007…009 | Recognized global GET or HEAD requests with bodies, fresh listener references on removal, and shared reference values in array fills. Dynamic options, wrapper APIs, capture flags and intentional sharing require review. |
| TYPESCRIPT-009…010 | Missing awaits on returned promises in error-handling contexts and unknown values in rejection callbacks. Check both `.catch(handler)` and the second argument to `.then(success, handler)`. Redundant awaits on non-promises fall outside TYPESCRIPT-009. |
| BOUNDARY-076 | Bare initialization imports inside recognized domain and application layers. Move initialization to composition. A flat package has no implicit inner layers. Global style policies remain independent. |
| TYPESCRIPT-011 | Unsafe narrowing in adapters selected by the active ports and adapters policy. Validate incoming unknown values before use. Assertions to `any` are outside this check. The TypeScript lint profile separately forbids explicit `any`. |
| REACT-039…042 | Positional list keys, missing or unrecognized native button types, constructed provider values and object-like default props in production JSX (`.js`, `.mjs`, `.jsx`, `.tsx`). Applies to React clients and confirmed React package scopes. Review static lists, forwarded button props and intentional identity changes. Measure render cost before changing memoization or hook dependencies. |

`QUALITY-010…013` are separate heuristics. A value equal to its threshold passes. Each finding includes its location and the observed and configured values when the pinned provider format is recognized. Otherwise the diagnostic preserves the provider message and explains the measurement limitation. Count distinct IDs per file for a summary and retain individual locations for review.

| ID | Metric | Complete default options |
|---|---|---|
| QUALITY-010 | Cyclomatic complexity per function | `{ "max": 50 }` |
| QUALITY-011 | Lines per function | `{ "max": 200, "skipComments": true, "skipBlankLines": true }` |
| QUALITY-012 | Block nesting depth | `{ "max": 5 }` |
| QUALITY-013 | Distinct imported module specifiers with bindings per file | `{ "max": 20, "ignoreTypeImports": true }` |

By default, `QUALITY-010` warns at 51 points. Set `tooling.rules.QUALITY-010.options.max` in a complete rule declaration to choose another limit for the project.

Local paths count even within one feature and layer. Several imported names or repeated imports from one specifier count once. Side-effect-only imports and re-exports do not increase the count. By default the check also skips type-only imports including inline types. Composition and registry files often have a legitimate reason to import many modules.

Omit a rule to use its defaults. A complete override under `tooling.rules` can set a threshold from 1 to 4,294,967,295 inclusive, boolean switches, severity and repository-relative exceptions. Other new checks accept only an empty options object. For example, this declaration requests the default review of function length.

```yaml
tooling:
  rules:
    QUALITY-011:
      enabled: true
      severity: warning
      exceptions: []
      options:
        max: 200
        skipComments: true
        skipBlankLines: true
```

`inspect-rule` describes the contract. `inspect` and `context` show owner policy before execution. Use `execution.records` to confirm the actual paths, provider version, selected project where relevant and completion, including clean files. A missing or ambiguous project leaves project-dependent coverage unknown. Typed checks require verified membership and compatible project discovery. Inline directives can prevent native execution and leave a visible gap. Exceptions and disabled rules provide no passing evidence. The ESLint-only and checks-only modes, repository checks, type checking and dead-code analysis do not select these native checks.

### Checking a repair across rules

Start with `matlas context PATH --select /verification/applicableRules` for the file and `matlas inspect-rule ID --format text` for the repair, recognition limits and a complete configuration example. Read all findings for the affected owner before editing. A parser error can leave one file unchecked while findings for its siblings are already available.

| First finding | Check in the same edit |
|---|---|
| QUALITY-005 inside a catch | When wrapping a failure, keep the caught value as `cause` (QUALITY-004). If the only operation would be `throw error`, remove the redundant catch and keep any finally cleanup. |
| QUALITY-006 with asynchronous work | Return each promise and await the group when independent, or use a sequential loop. An async `forEach` callback discards its result (TYPESCRIPT-007). A returned promise may also need an await before cleanup (TYPESCRIPT-009). |
| TYPESCRIPT-011 at an adapter | Assign untrusted input to `unknown`, validate it, and use the narrowed value. Casting through `unknown` to the desired type also triggers TYPESCRIPT-003. Keep validation helpers private unless they implement a declared port. |
| IMPORT-003 in an inner layer | Use a declaration-level type import. Move any required initialization to composition or bootstrap. Adding a bare import in the same layer can trigger BOUNDARY-076. |
| REACT-039 in an editable list | Keep row identity independent of the current field values. Test focus after editing and state after insertion or reordering. |
| REACT-041 and REACT-042 | Stabilize invariant defaults first. If memoizing the provider value, call the hook unconditionally with the reactive inputs it reads (REACT-017 and REACT-022). |
| QUALITY-010…013 together | Review the function, file and owner together. Try a local guard or private helper before introducing a new module. Creating a barrel to reduce the dependency count can violate API-005 or API-024. |

Save two reports outside the repository with the same scope, for example `matlas check --owner application:web --output /tmp/before.json` and the same command with `/tmp/after.json` after the edit. Use `matlas review /tmp/before.json /tmp/after.json` to look for new findings and coverage changes. If an edit crosses an owner boundary, include the affected owners in both checks.

## Architecture effects and controls

Architecture policy effects express responsibilities, allowed or forbidden activities, conditions, and structural presence in a declared scope. The model records the owner, scope, and affected targets in separate fields. Evaluators combine constraints on the same subject and evaluate each different subject on its own terms.

Policy projection and path inspection return resolved context, evaluation, and related controls. Their results can include `allowed`, `forbidden`, `conditional`, `mixed`, `out-of-scope`, or `unknown`. `unsupported` indicates that the requested effect has no evaluator. Structural presence is a separate dimension. Parent rows can summarize differing child constraints as `mixed` without assigning one child's policy to the whole tree.

These APIs describe the resolved contract. For observed facts, run the analysis checks with the relevant adapters and review their evidence.

For `feature-layered` packages, the workspace graph checks for missing
feature entries (`STRUCTURE-011`), files outside the declared layers and
entries (`STRUCTURE-012`) and undeclared features (`STRUCTURE-013`). On
resolved production imports it checks access to another feature's private
modules (`BOUNDARY-070`), imports of the same feature's entry
(`BOUNDARY-071`) and imports of the package facade from within a feature
(`BOUNDARY-072`). `API-020` requires a statically visible named export in
each entry. Client and server applications can require the same check for
each configured module entry with `architecture.decisions.named-exports: true`.
An absent or false decision leaves this application check inactive.
`API-021` checks resolved re-exports to a different owner. These
checks do not infer symbol ownership through arbitrary runtime operations.
Scope and exceptions use the importing file or the
expected path of a missing entry. See [package layouts](architecture.md#package-layouts-and-ports).

For opted-in packages and their individually enabled features, `check`, `repo` and `lint --checks-only` use the
package's resolved production files and local import graph. Both layouts
apply `BOUNDARY-039` through `BOUNDARY-042`, `API-006`, `STRUCTURE-009` and
`STRUCTURE-010`. Port and adapter filenames include `-port` and `-adapter`.
`BOUNDARY-063` checks named exports selected by
`tooling.rules.BOUNDARY-063.options.entries` under the package composition
root. Each entry supplies a repository-relative `file` and an `export` name.
TYPE-001, TYPE-003 and TYPE-004 apply to eligible TypeScript sources by default. Control each rule independently under `tooling.rules`. The analysis recognizes package port
contracts and their referenced types within the same ports boundary.

The directional ports-and-adapters layout activates `STRUCTURE-008` for source
placement and `BOUNDARY-059` through `BOUNDARY-062` for resolved dependency
edges. `API-006` checks outbound adapter declarations in this layout, and
`API-010` checks recognized exported inbound adapter signatures for an
application-owned inbound port. Declaration evidence establishes a static
relationship. Runtime binding and behavior require execution evidence.
A named exported function in the outbound adapter directory returning
`boolean`, `void`, or a promise of either declares no port. API-006 reports
that missing contract. Keep internal helpers private or place shared
infrastructure helpers outside the adapter directory. A factory returning
`Promise<StorePort>` can establish a declaration through its own named port.
Unresolved wrappers retain unknown coverage.

For API-006, a factory can accept a `Response` parameter and declare its
outbound port as its return type. Returning `Promise<Response>` alone cannot
establish that relationship. Explicit imports and local declarations take
precedence. An unbound `Response` in the return type remains
`unresolved-type:Response`, even when the project includes DOM declarations.
The static collector cannot infer a standard global from its spelling across
projects with different libraries or ambient declarations.

The UI binding graph follows explicit named re-exports, including aliases,
through local facades. A call to an external export reached this way is
treated like a direct external import. Missing local targets, cycles,
ambiguous exports and unresolved wildcard exports retain unknown evidence.

For `z.infer<typeof schema>` and the equivalent Zod `output` type, MonoAtlas
uses the result type from its TypeScript compiler in the uniquely discovered
project containing the definition. Named, namespace, aliased and inline imports
use the same observation. Data properties, supported standard containers,
unions, recursive data and supported literal or numeric/string indexed accesses are inspected for port references. A
callable result establishes port identity only when its named declaration can
be matched to an observed port boundary. Anonymous callables, unresolved
types, ambiguous project membership, unsupported type
computations and compiler errors retain unknown coverage. Compiler config,
read source and declaration files, and module-resolution probes contribute to
freshness and provider cache identity. This observes the declared TypeScript
result of the schema, including an annotated transformation, without executing
the schema at runtime.

- `API-011` requires each recognized required operation in `application/ports/in`
  to have an explicitly typed implementation in the same owner's application
  layer. A named factory can return the whole port. Individual functions can
  use an indexed operation type such as `BillingPort["refund"]`, including
  with `satisfies`. MonoAtlas records the implementation relationship in
  `context`.
- `API-012` checks the designated public entry of a directional provider.
  For feature-layered packages, this includes each feature’s index and named
  entries. Package-wide layouts use source entrypoints and declared runtime
  and types entries in the package contract.
  Keep the provider's outbound ports in the private application factory and
  export a bound operation whose signature describes business inputs and
  results. The check follows named re-exports and supported explicit types,
  including nested dependency objects. Inferred signatures and dynamic
  exports may require manual inspection.
- `BOUNDARY-063` checks production composition exports listed in
  `tooling.rules.BOUNDARY-063.options.entries`, each with a repository-relative
  `file` and an `export` name. A confirmed missing or mismatched port binding
  is an error by default. Unresolved bindings produce a warning at the
  affected location and unknown execution coverage. Direct adapter factory
  calls, explicitly typed same-owner composition callable constants and
  factories, local constants, and recognized conditional variants can establish
  the binding. Forwarded parameters can obtain their named port type from a
  non-generic contextual function or object method signature with a unique
  declaration. Dynamic container lookup requires review or a statically
  visible binding at composition.

Both layouts apply `STRUCTURE-009` to source filenames under the port root
and `STRUCTURE-010` to filenames under the adapter root. Filenames include
`-port` and `-adapter` respectively, such as `place-order-port.types.ts` and
`memory-order-adapter.ts`.

## Operation and entrypoint checks

[Operation contracts](../../packages/analyzer/README.md#operation-contracts) describes the source declarations,
supported evidence, diagnostic limits and testing, package and tooling checks
introduced after the [Execbook audit](../audit-data/README.md).

## Authoring a rule

Before adding an ID, state one requirement, the evidence needed to evaluate it, and a repair that satisfies it. Reuse an existing ID with the same meaning. Give independently applicable obligations separate IDs.

Define stable rule metadata in `features/rules/domain/`. Define policy effects, decisions, and application semantics in `features/architecture/domain/`. Keep check orchestration in `features/analysis/application/`, provider fact collection in the relevant `infrastructure/` adapter, and wiring in `composition/`. Expose the common contract to the CLI and web through thin `public/` entry points.

Diagnostics should identify the recognized problem and give a concrete repair that satisfies the architectural requirement. Document recognition limits for runtime registration, dynamic imports, and other cases outside the checker's supported patterns.

Repository-authored rules register through `.monoatlas/index.js`. The [installed-consumer fixture](../../scripts/acceptance/fixtures/no-legacy-call.mjs) shows a rule definition, a matching ESLint executor, and a file scope. Use `inspect-rule --workspace ID` to inspect a local registry entry.

## Evidence and review

Review a rule as one requirement with its activation and parameters. Validate both matching and non-matching cases, including nearby unsupported forms. Check that disabled rules and configured exceptions behave as declared, and that failures remain execution errors. Verify inspection and coverage separately from checker semantics.

Use the registry and catalog validators to check contract completeness. Test the detector at the adapter boundary, the evaluator against recognized facts, and the public integration through the supported consumer entry point when the public contract changes. Include nearby valid cases to verify the checker's scope.

### UI presentation and style requirements

The optional UI decisions activate separate requirements; existing STYLE-001–006
retain their meaning. See [UI decisions](architecture.md#ui-presentation-and-style-decisions)
for where to declare them. Rule controls and path exceptions remain separate
from activation.

| ID | Requirement |
| --- | --- |
| STYLE-007 | Static CSS Module reads name a recognized export. |
| STYLE-008 | Recognized custom-property references have a known supply or fallback. |
| STYLE-009 | CSS Module exports are not behavioral DOM selectors. |
| STYLE-010 / 011 / 012 | Reads of declared attributes, custom properties, or named containers are authorized. |
| STYLE-013 / 014 / 015 | Writes of declared attributes, custom properties, or named containers are authorized. |
| STYLE-016 | Private CSS Module exports have a statically observed consumer. |
| STYLE-017 | Recognized co-applied classes do not conflict in the supported cascade subset. |
| BOUNDARY-074 | Raw presentation signals are read only in declared allowed locations. |
| BOUNDARY-075 | Reserved host preference keys are selected only in declared allowed locations. |
| TYPESCRIPT-008 | Typed switches over finite unions explicitly handle their members. |

These checks establish static facts, not browser behavior. Dynamic selectors,
imports or values, unresolved files, and unsupported stylesheet syntax can
leave facts unknown. STYLE-016 needs a sufficiently complete importer graph;
STYLE-017 compares only its recognized co-application and cascade subset.
TYPESCRIPT-008 needs an unambiguous owner TypeScript project and type-aware lint;
a generic `default` does not replace explicit union cases. Inspect execution
and unknown coverage rather than interpreting an empty diagnostic list as proof
of complete analysis.
