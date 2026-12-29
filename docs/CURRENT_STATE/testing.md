# Testing

MonoAtlas models test ownership, discovery, execution and evidence as separate
parts of a repository contract. Static analysis checks declarations and
recognized source facts. Suite execution is an explicit operation. See [usage](usage.md) for
CLI setup and [workflow](workflow.md) for planning and applying repository
changes.

## Ownership and placement

Tests belong to the same application, package, technical workspace or
repository owner as their subject. A managed owner declares source roots and a
test root. By default, tests for a source responsibility mirror that
responsibility beneath the owner's test root. Owner-wide collaboration tests
belong under that owner's `integration` or `e2e` directories. Tests joining
owners belong to repository integration or end-to-end roots unless a suite
explicitly declares owner-local placement.

Unit tests may omit scenario headers. Integration and end-to-end tests declare
their scenario, targets, flow and expected outcome in a header. A `@covers`
field can connect a scenario to a behavior requirement. These annotations are
inputs to static checks. Review the assertions and execution evidence for
the described behavior. For JavaScript and TypeScript, the parser reads
comments in the source file. Example headers inside strings or template
text are data. Comments inside interpolation expressions still count.

The TypeScript and JavaScript naming profiles distinguish `unit`,
`integration` and `e2e` tests. The configured runner and suite selectors
determine executable files. Fixtures and support files are
kept under the test root and excluded from execution unless a suite selects
them. A `support` directory under a declared source root keeps its
production role by default. A declared test root or recognized test evidence
can still classify files inside that directory as test support or tests.

Owners and their roots are shared with workspace and architecture analysis.
Nested workspaces use the most specific declared owner. A technical owner can
represent code outside an npm package. An owner marked `unmanaged`
or `no-executable` requires an explicit reason.

## Configuration and evidence

The optional top-level `testingSystem` declaration supports
`monoatlas.testing-system/v1`, `monoatlas.testing-system/v2` and `monoatlas.testing-system/v3`. All three versions
use `owner-mirror/v1`. The declaration explicitly lists
owners, suites, gates, behavior requirements, quarantines and deviations.
Each suite declares its owner, level, selectors, runner and version, working
directory, command and configuration, environment, timeout, retry policy,
capabilities, variants or shards, prerequisites, participants and coverage.
Gates name the suite, variant and shard combinations they require.

The configuration reader requires complete declarations. `init` and the
`tests example` command can propose a starting configuration, but examples do
not fill missing values during analysis. `tests schema` prints the shared
schema. Use `tests inspect` to review resolved suites and gates, and use
`tests discover` only when intentionally asking a configured runner to
discover tests.

### Test imports and runner evidence

For TEST-001, an unresolved import reached through a shared helper produces
one unknown fact with a sorted `tests` list of dependent test paths. Import
locations, specifiers and resolution reasons distinguish separate facts.
Execution records, rule controls and exceptions still apply per test.

An owner-matched Vitest or Playwright suite can supply TypeScript runner
evidence for a selected test. Suppose the test imports `./helper.js` and
`helper.ts` imports `./target.js`. For an unambiguous relative value import
through a test-only `support`, `fixture` or `setup` file, the resolver can
follow the second edge to `target.ts` under `typescript-test-runner`.

If an ordinary Node consumer also imports the helper, the Node path still
needs an emitted artifact or an unambiguous output mapping. Without that
evidence the target source may be known while Node resolution is `unknown`.
Static analysis can miss computed loads and external hosts. Resolving a
path alone establishes neither permission to import it nor actual execution.

VITEST-001 recognizes Node assertion calls through named `strict` imports
such as `import { strict as check } from "node:assert"`. Supported methods
include `check.equal`, `check.deepEqual` and `check.rejects`. Observe the
returned promise for asynchronous assertions. A shadowing local binding or
an unrecognized method provides no assertion evidence.

### Participant topology (TEST-025)

A suite's `participants` declare the expected real and mocked collaborators.
The scenario target identifies the subject under test. TEST-025 compares the
declared participants with recognized harness facts, including attributable
mock calls and statically identifiable workspace process entrypoints.

HTTP endpoint ownership is a known recognition limit. A dynamic URL passed
to `fetch`, including a URL returned by a fixture that starts a server on an
allocated port, can leave the participant unresolved. The collector does not
trace the endpoint through fixture calls, process messages and transport
callbacks to the listening application. A declared participant alone cannot
establish that relationship. Inspect `TEST-025` findings and participant
topology limitations with `matlas tests inspect --file PATH --format json --full`.
An unresolved participant can produce `unknown` even when the integration
test passes. Keep the actual suite participants and scenario targets declared
accurately. Extending endpoint recognition requires independent evidence
linking the endpoint to its application, including the distinction between
real and mocked participants.

### Managed Vitest policy

Version 1 excludes `vitestPolicy`. Version 2 requires an explicit choice.
Use `vitestPolicy: null` to leave the additional checks inactive, or select
the following profile. Retain the complete owner, suite and gate declarations
when migrating. `matlas tests example --profile vitest-policy` provides a full
example. The architecture API offers `createVitestPolicy(limit)`,
`proposeTestingSystemV2(declaration, policy)`, `resolveVitestPolicy(system)`
and `managedVitestSuiteIds(system)` for reviewing the change.

```yaml
apiVersion: monoatlas.testing-system/v2
vitestPolicy:
  scope: all-managed-vitest
  execution:
    pool: forks
    isolate: true
    fileParallelism: true
    sequenceConcurrent: false
  nestedAnalysis:
    matlasCheckMaxWorkers: 1
```

The profile covers all managed Vitest suites. Vitest still owns scheduling,
worker count, project configuration, retries and coverage. The nested limit
is a positive integer for explicit `matlas check --workers N` calls inside
tests. A single Vitest worker is valid with file parallelism enabled.

| Checks | Subject |
|---|---|
| VITEST-016, VITEST-019 | Native Oxlint checks for unawaited polling assertions and pending cases alongside existing checks. |
| VITEST-032 through VITEST-035 | Conditional registration, excessive nesting, duplicate hooks and unqualified exception assertions. |
| VITEST-036 through VITEST-039 | Collection-time calls, typed mock imports, large inline snapshots and missing hints for multiple snapshots. |
| TEST-038 through TEST-041, TEST-044 | Fixed ports, shared writes, concurrent environment changes, production source writes and nested analysis limits. |
| TEST-046 through TEST-049 | Effective isolation, file parallelism, pool and global case concurrency for each observed project and shard. |

Use `tooling.rules` and application controls for severity, activation and
supported options. Path exceptions only affect file checks. Static
recognition is bounded by the operations and values the adapter can resolve.
The analyzer reports unresolved targets separately. Run `matlas check` and
the required test gate in CI. A static scan alone cannot prove execution.

The Vitest reporter records a versioned profile for the run, suite, variant,
shard and project. `tests inspect` shows the stored assessment alongside
declarations. `tests verify` checks current, trusted evidence without starting
Vitest. Missing proof requires another run. A violation of an error-level
requirement fails the gate. TEST-047 defaults to a warning. A broken report
protocol is an execution error. Changes to test inputs or the selected
policy invalidate earlier proof. Declare environment overrides affecting
execution in the suite's `environmentVariables`.

For Vitest 5, set the suite's `cwd` to the selected project's root so
coverage globs resolve correctly. The adapter uses `list --filesOnly` before
a run and collects cases from execution. Explicit discovery uses
`list --staticParse=false` to include dynamically registered tests. Loading
test modules can run top-level code. Use `tests inspect --format json --full`
for the selected run groups, profile settings and per-rule assessments.
Static checks expose unresolved operands in `testing.limitations`, including
the operation location and affected rules. A file that cannot be read,
parsed or attributed to a unique suite still leaves blocking unknowns.

## Test execution policy

Use `matlas tests example --profile execution-policy --full` for a complete
`monoatlas.testing-system/v3` example. The contract still requires the
v2 `vitestPolicy` choice. Set it to `null` to disable the Vitest profile.
Each v3 suite also requires `executionPolicy`. A null suite policy disables
the extra execution requirements. The managed Vitest checks remain active
when the repository selected that profile. With the Vitest profile off,
Vitest suites must use a null suite policy.

Start a Vitest suite with this fragment and measure before raising the cap.

```yaml
executionPolicy:
  environmentProof: project
  maxWorkers: 1
  maxConcurrency: 2
  budget: null
environmentVariables:
  MONOATLAS_TEST_WORKERS: { classification: public, required: false }
  MONOATLAS_CI_TEST_WORKERS: { classification: public, required: false }
```

| Runner | Evidence and limits |
| --- | --- |
| Vitest 5.1.2 | The reporter records project settings. Choose `module` to require an environment observation for each selected file, `project` for the project default or `none` for neither. A jsdom test does not run in a browser. |
| Node test runner | The adapter sets `--test-concurrency` for files. Use `environmentProof: none` and `maxConcurrency: null`. |
| Playwright | The adapter sets `--workers`. Use the same restrictions as Node. Give each run private services, browser state and output directories. |
| External bridge | Keep `executionPolicy: null`. The bridge reports its capabilities and retains its own scheduling. |

The optional memory model uses `budget: { reserveCpu: 1, reserveMiB: 2048, workerMiB: 1536 }`
as an example. Measure the entire process tree including child tools. Reserve
memory for the OS and services. The effective count is the smallest of the
CPU slots after reserve (at least one), whole memory slots and declared,
operator and CI caps. A known shortfall stops preparation. The first suite
reason identifies `preflight:TEST_BUDGET_OVER_BUDGET` and gives available
memory and the minimum for the reserve plus one worker in MiB. A runner that
could not start provides no version for comparison. Unknown available
memory with an active budget selects one worker and emits a warning. A heap
limit applies to one runtime and cannot enforce a machine-wide memory budget.

For simultaneous tasks, allocate capacity in the parent first. The Node
entry `@monoatlas/analyzer/testing` exports `readTestBudgetInputs`,
`resolveTestBudget` and `validateTestBudgetAllocations`. Validate the combined
worker count, memory including service overhead, database connections,
browser instances and children. Pass each allocation as a smaller
`MONOATLAS_TEST_WORKERS` or isolate the tasks in separate containers. The
calculation is an estimate. It does not reserve RAM across unrelated agents.

### Diagnosing a run

1. Run `matlas tests inspect --file PATH --format json --full`. Check every
   matching entry in `suitePlans`. Its patterns, variants, prerequisites and
   gates explain the selection. Resolve ambiguous ownership before running.
2. Follow the variant command in `repairCommands`. Inspect `budgetPreview`
   for the current host and `recordedBudgets` for the previous allocation.
   Neither is a process count. Module durations can overlap within a shard.
3. Run `matlas check`, then `matlas tests run --gate ID` and
   `matlas tests verify --gate ID`. Use `--force` on the gate run for a fresh
   measurement. The generated default gate is `generated-primary` when a
   test gate was created. Always use the actual gate from inspection.
4. Exit 1 means a violation or failed test. Exit 2 indicates a configuration
   or execution error. Exit 3 requires complete, current, trusted evidence.
   Inspect the rule ID, expected and observed values and reason. A JSON
   import alone cannot establish trust. The gate needs a complete shard group
   for each variant and current inputs. A focused test cannot replace it.

In an active v3 Vitest profile, TEST-050, TEST-051 and TEST-052 check
recognized concurrent clock, global and working-directory mutations,
including inherited concurrency. Inject local dependencies or use a
sequential test with guaranteed cleanup. VITEST-040 warns about misplaced
hoisted APIs. Move only independent mocks to module scope. Use a
case-scoped alternative when setup depends on case state. TEST-047 remains
a warning about file parallelism. TEST-053, TEST-054 and TEST-055 assess
environment, worker and case-concurrency proof separately. Path exceptions
apply only to file checks. Dynamic targets or unknown helper behavior can
remain unresolved. Review limitations and reproduce suspected races with
one worker and the normal budget.

### Upgrading

Keep v1 or v2 to retain its existing semantics. Preview `matlas tests migrate`
and inspect the changed fields and newly active checks. The preserving plan
sets new suite policies to null and represents the missing v1 profile as
null. A v2 profile remains active and gains the v3 static checks.
Use `--profile recommended` to preview an explicit one-worker proposal.
Review the changes before adding `--apply`. Save the previous files in
version control. To roll back, restore only the planned files and rerun
the check and gate commands for the restored declaration.

### Runner and gate commands

Custom runners speak the versioned `monoatlas.test-bridge/v1` protocol.
The runner owns test discovery and execution. MonoAtlas records the evidence
and checks it against the configured suite, variant, and gate.

Use the test commands to execute suites and manage evidence.

```bash
matlas tests run --suite client-unit --variant default --format json
matlas tests run --gate ci --format json
matlas tests run --gate ci --force --format json
matlas tests verify --gate ci --format json
matlas tests import --evidence /path/to/evidence.json --format json
```

`run` invokes the configured commands and records results. A gate run covers
the combinations selected by that gate. Fresh trusted results may be reused;
`--force` requests execution again. `verify` evaluates existing evidence
against current inputs and the gate contract. `import` treats an uploaded
receipt as untrusted unless the integration independently verifies its origin. Changes to inputs during
a run make the resulting evidence stale.

Compare `inputChanges` for the shared inputs with `runnerInputChanges` for
the runner's own scan. Both scans exclude Git-ignored build products under
`bin` and `obj` next to a `.csproj`, `.fsproj` or `.vbproj`. Tracked files,
explicit inputs and selected tests still count. A directory named `bin` in
a source tree without a project file receives no such exemption.

When a trusted receipt is stale, inspect `runs[].verificationInputChanges`
for differences since execution. The path lists identify additions,
deletions and edits. A change to `repository:selection` identifies Git
membership or selection rules. Check `metadataFields` for `revision`,
`environment` and other execution changes. Values of environment variables
are omitted. A Git commit can change the revision independently of file edits.

Tests and prerequisites may read files dynamically. The shared input scan
therefore retains files under `.monoatlas/reports/`, even Markdown without
an observed import. Moving a report can invalidate evidence before committing
it. Store disposable reports outside the checkout when they are unrelated
to execution. Keep test fixtures and declared inputs in the measured roots.

Native Node coverage records the analyzer's converter manifest under
`runner-package:v8-to-istanbul` for both execution and verification.
With `coverage.mode: none` there is no converter input. An interrupted
preflight leaves coverage evidence unavailable. TEST-032 names missing
production evidence when an actual coverage report omits required sources.

The CLI returns status 0 when the requested operation is satisfied, 1 for a
violation or test failure, 2 for configuration or execution errors, and 3
when evidence is insufficient, partial or stale. Discovery, execution,
coverage, capabilities, skip or flaky handling, and behavior review are
separate evidence dimensions. Use `tests verify` to check a test gate.

## Test MonoAtlas

From the repository root, `npm test` runs the configured Vitest projects for
the analyzer, CLI, web client and server. The acceptance scripts below exercise the runtime and testing system.

Analyzer, CLI and repository tests use two Vitest projects in `vitest.config.js`.
`packages-unit` allows 30 seconds per test and hook. `packages-integration`
allows 180 seconds per test and 60 seconds per hook, including when collecting
coverage. Keep the outer test and hook deadlines in that configuration. Retain
operation-specific deadlines in fixtures and subprocess calls, especially when
asserting timeout, cancellation or recovery behavior. The analyzer coverage job
keeps its resource-based worker budget with a maximum of two workers in GitHub
Actions. CI retains the shard reports on failure so case durations and errors
can be compared before changing either budget.

```bash
npm run test:acceptance -- server-runtime
npm run test:acceptance -- server-background-runtime
npm run test:acceptance -- testing-system
npm run test:acceptance -- testing-session
```

Acceptance checks exercise the analyzer and CLI through generated or installed
consumer projects where the feature requires a public integration boundary.
The `npm run check` script is the repository's integrated quality gate and
includes tests, contract and readiness checks, MonoAtlas checks, web tests and
lifecycle acceptance. Run it when validating a complete change.

### Verifying UI policy changes

For each selected UI rule, exercise a passing and failing case, disabled
controls and path exceptions, then inspect the selected owner, target, execution
and unknown coverage. Include unsupported or dynamic forms and missing inputs
so a clean diagnostic list is not mistaken for complete observation. Test
native styles and lint channels separately, and test typed switches with a
matched project and with unresolved project coverage. For cross-owner DOM
contracts and host policies, include both allowed and denied consumers and
scoped runs after provider changes. An installed consumer exercises the public
configuration and command surface; static checks do not replace browser tests
for presentation, portal inheritance, or runtime cascade behavior.
