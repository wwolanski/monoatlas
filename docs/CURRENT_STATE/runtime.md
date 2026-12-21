# Runtime behavior

This document describes the current state and server runtime contracts
supported by MonoAtlas. Architecture ownership and import boundaries are
covered in [architecture](architecture.md), while rule activation and evidence
are covered in [rules](rules.md). See [usage](usage.md) for the CLI and
[testing](testing.md) for test execution and evidence.

## Analyzer runs and incomplete evidence

The public `check` command enters the repository analysis lifecycle at
[`analyzeRepository`](../../packages/analyzer/src/features/analysis/composition/analysis.ts).
It calls [`loadRepository`](../../packages/analyzer/src/features/analysis/application/analyze-repository.ts)
to resolve and validate repository configuration, then
[`prepareRepositoryWorkspace`](../../packages/analyzer/src/features/analysis/composition/workspace-analysis.ts)
to assemble workspace operations. The
[run machine](../../packages/analyzer/src/features/analysis/application/state/workflows/run-machine.ts)
owns lifecycle transitions; the
[work scheduler](../../packages/analyzer/src/features/analysis/composition/workflow-state/work-scheduler.ts)
coordinates individual
[work machines](../../packages/analyzer/src/features/analysis/application/state/workflows/work-machine.ts),
including draining after cancellation or failure.

The application pipeline is explicit. [`observeWorkspace`](../../packages/analyzer/src/features/analysis/application/observe-workspace.ts)
collects repository inventory, graph, scope, tool identity and input freshness.
[`prepareWorkspacePlan`](../../packages/analyzer/src/features/analysis/application/workspace-plan.ts)
uses those observations and the stage declarations to return a stopped result,
a read plan or a write plan. Observation and planning may read repository
inputs and prepare task descriptions; they do not execute code checks or write
source files. [`executeWorkspace`](../../packages/analyzer/src/features/analysis/application/analyze-workspace.ts)
dispatches the selected plan. [`executeReadPlan`](../../packages/analyzer/src/features/analysis/application/execute-workspace.ts)
runs repository checks, extensions and provider work, keeping each result
separate until replies settle. [`finalizeWorkspace`](../../packages/analyzer/src/features/analysis/application/finalize-workspace.ts)
assembles the report, checks input freshness, derives summaries and coverage,
and publishes the evidence fingerprint.

For `lint --fix`, execution performs the write plan once, creates a fresh
resolver context and prepares a new observation and ordinary read plan with
`--fix` removed. The post-fix checks therefore use the same read path as
`check`. If cancellation is accepted during the write phase, remaining writes
and the reporting pass stop, and the report retains the possible-write warning.

Repository facts and execution evidence answer different questions. Inventory,
scope, graph and fingerprints describe what analysis observed. Execution
records identify a rule and executor, owner, scope and outcome. A normal
provider result can contain findings; a timeout, failed cleanup or unselected
scope remains visible as an evidence or coverage gap even when other providers
finish normally.

For a local repository check, build the packages and save the full report
outside the repository so the report itself cannot change the inputs.

```sh
npm run build:packages
report=$(mktemp)
node packages/cli/bin/matlas.js check --format json --full > "$report"
result=$?
node --input-type=module - "$report" <<'JS'
import { readFileSync } from "node:fs"
const report = JSON.parse(readFileSync(process.argv[2], "utf8"))
console.log(report.status, report.diagnostics.length, report.errors.length)
for (const record of report.execution?.records ?? []) {
  if (record.status === "unknown") {
    console.log(record.ruleId ?? record.executor.rule, record.owner, record.scope.description)
  }
}
JS
printf 'CLI exit code %s\n' "$result"
```

A zero exit code can accompany a `partial` report. Inspect unresolved
execution records alongside the findings and errors. The top-level
`unknown` collection contains observations, including reviewed dynamic
loads, and has a different count from the execution records. Check the
owner and affected paths before making a change. See [following an
analysis](usage.md#follow-an-analysis) for the trace and local server views.
Keep full reports private because they can include repository paths.

When testing a different build, install its matching analyzer and CLI
archives together. Recreate and review saved change plans if the planning
catalog fingerprint has changed. A rollback restores the previous pair for
subsequent invocations. It does not undo changes made to project files.

## Local workspace service

The TypeScript server serves the built desktop client on loopback. Its startup
arguments select a repository root and port. The client submits CLI arguments
to the server, which uses the selected root as the command's working directory
and returns the process output and exit status. See the [web workspace guide](../../apps/web/README.md)
for the startup command.

## Client state

State ownership follows the application or feature that uses it. Feature
application state belongs to that feature. UI state belongs to the feature
view that shares it. Repository-level client state, such as workspace
selection or shell preferences, belongs to the application. Component-local
React state remains with the component or presentation hook. Remote-data
caches belong to their selected cache integration and infrastructure adapter.
URL, DOM, worker and third-party library state remains with the owning platform
or adapter.

The optional `client-state`, `ui-state`, `workflow-state` and `global-state`
extensions select their respective state models and bindings. Decisions such
as engine, selectors, binding and access mode apply within their declared
owner. With `custom`, the consumer supplies the implementation and verifies
its behavior.

Composition creates state instances, connects dependencies and owns their
lifecycle. A seeded global-state provider keeps its own store instance across
rerenders and creates a new instance after remount. Feature code receives
state and operations through its composition boundary. Workflow definitions
describe transitions. With XState, composition creates and stops actors, and
infrastructure ports provide effects. UI bindings send events and subscribe
to snapshots without owning actor lifecycle.

## Generated server runtime

The server architecture can declare HTTP, scheduled jobs and workers
independently for each application. The configuration, CLI, web configurator
and generator use the same repository model. Application paths are relative to
the server workspace root. Analysis inspects configured entry and bootstrap
files and recognized registrations.

The business API of a module is its public `index.ts` entry. HTTP registration
is exposed through a separate root-level `register-http.ts` entry, keeping
transport wiring out of the public business API. Database, queue and external
service implementations belong behind the owning module's infrastructure
adapters and application ports. Application assembly connects modules to
their runtime adapters.

Scheduled jobs declare an assembly entry, bootstrap and job identities.
Workers declare an assembly entry, bootstrap, queue names, consumer identities
and handlers. Each registration identity must be unique within its startup.
Local-time schedules include an IANA time zone. Custom worker adapters have
an explicitly declared file and export. The generated scaffold includes
in-memory runtime examples. Separate processes need a shared transport
adapter for message exchange. Retry and delivery behavior require execution
tests against that adapter.

Schedule placement and activation checks also recognize custom recurring
clocks when a source call starts recurring callback work and the enclosing
function returns a stop callback or registers a shutdown hook for its handle.
`SCHEDULE-003` and `SCHEDULE-007` apply to these observations. Reachability,
job identity and the lifetime of a timer returned through another adapter
remain unproven. The source analysis retains this classification when a caller
stops that timer in `finally`. One-shot timeouts
are outside this recurring-clock recognition.

HTTP applications declare their Fastify assembly and module registrations.
The generator can create an API boundary and persistence adapters. The
`full-system` seed provides a React/Vite client, a Fastify API, shared
`contracts` and `core` packages and a choice of memory or PostgreSQL
persistence. Its versioned transport schemas are shared by Fastify validation,
serialization and typed consumers. Domain models remain behind module
boundaries, with explicit mappers to transport DTOs.

In canonical repository YAML, a server application declares HTTP at
`applications.<id>.architecture.extensions.http`. The extension selects
`engine: fastify` and has a complete `decisions` map. Decision IDs include
`cors`, `rate-limit`, `helmet`, `multipart`, `jwt`, `openapi-import`,
`openapi-export` and `openapi-publication`. Use `null` for disabled nullable
choices and a boolean for `helmet`. Active decisions have typed parameters.
Rate limits use `max` and `timeWindowMs`; CORS declares an origin value or
environment key, credentials and whether requests from other origins are
rejected; multipart declares each supported limit and its file-size-limit
behavior. JWT names its secret environment key. OpenAPI import, artifact
export and publication on an explicit route remain separate decisions.
Publication requires export.

The public architecture API exposes the option definitions, disabled proposal,
validation and declaration preview used by UI and CLI clients. Generator
projection uses the same option map to select plugin dependencies and emit
factory registrations for standalone server and `full-system` API seeds. The
standalone server seed proposes an OpenAPI artifact at `dist/openapi.json`.
The accepted path is `openapi.json` or a path below `dist/` within the
application workspace. Preset values are proposals; configuration readers
validate the complete authored declaration instead of filling absent
decisions.

HTTP static rules recognize supported plugin registrations and configuration
inside the declared app factory. They check limiter budgets and windows, CORS
origin and credentials, the configured rejection hook, the Helmet header set,
multipart limits, the JWT secret source, Swagger registration, and the OpenAPI
publication route. Custom wrappers, unresolved values and unsupported control
flow can leave a requirement `unknown`. The build and its tests verify the
OpenAPI artifact path and content. Use `tests run` to record runtime behavior
such as CORS negotiation or rate limit renewal.

The React application's transport is the
`applications.<id>.architecture.decisions.transport` decision, with the target
API application ID and either `proxy` or `cors` mode. Direct CORS transport
requires CORS on the selected server. Server storage is the `storage` decision
of each module under
`applications.<id>.architecture.modules.<module>.decisions`. The
`ports-and-adapters` extension is scoped to each module at
`applications.<id>.architecture.modules.<module>.extensions.ports-and-adapters`.
The Node module directory is declared at
`applications.<id>.architecture.directories.modules`.
Request logging is the server application's `logging` extension. Its `redact`
entries are exact Pino paths such as `req.headers.authorization` or
`*.password`. Logging, schedules and workers are nullable typed extensions.
The rules recognize supported logging and storage wiring and direct JWT
verification for protected system operations. System authentication declares
each operation's access.

For OpenAPI-driven route policy, the `openapi-import` decision points to a
local OpenAPI 3.0 or 3.1 file and maps each operation to a source file and route
kind. The configuration reader resolves those operations into Fastify route
requirements. `openapi-export` declares the generated JSON artifact path, and
`openapi-publication` declares its HTTP route when the document should be
served. The standalone server seed proposes `dist/openapi.json`; system seeds
store their own application-relative artifact path in the API declaration.

`matlas routes <application>` compares authored HTTP policy with the routes
observed from the declared Fastify factory. Select proposals with `--adopt`
and save a plan to apply them. Set `routeCoverage.paths` under the HTTP
extension to require a declaration for each reachable explicit registration in
those application-relative source paths. An `ALL` route describes `app.all()`
and covers Fastify's supported methods. Declare `contentType: null` for a
response without a body bound to a schema with `type: 'null'`. A response content type
of `*/*` declares a fallback schema for media types. Dynamic registrations
and unsupported plugins can leave coverage unresolved.

## System contracts and effects

The optional top-level `system` configuration describes transport contracts,
operations, consumers, generated artifacts, environment keys and declared
authentication. A contract has an owning package, public entry, version and
schema sources. An operation belongs to an application and selects its
contract response schemas and statuses. A consumer explicitly selects a
contract version and public subpath. Transport contract versions are
independent of npm package versions.

Declared artifacts include their source paths and a source fingerprint. Their
owners are qualified references such as `{ kind: "application", id: "api" }`
or `{ kind: "package", id: "contracts" }`, so equal local IDs remain
unambiguous. These repository declarations use the canonical owner-oriented
`architectureVersion: 3` YAML model used by the checked-in config and owner
fragments. Readers retain compatibility with historical repository
configuration shapes. The web design contract is `RepositoryDesign` version 2.
Direct seed inputs use React `monoatlas.seed-design/v2`, server
`monoatlas.server-seed-design/v2`, and Notes
`monoatlas.system-seed-design/v3` envelopes. System applications use canonical
owner architecture declarations, client transport is under
`applications.<id>.architecture.decisions.transport`, and generated server
registration follows the HTTP extension.
Static analysis compares the declaration, current inputs and artifact
fingerprint. Run artifact generation and database migration as explicit tasks.
PostgreSQL startup and deployment require an explicitly prepared
database. The generated `npm run migrate` command is an explicit task.

Authentication configuration describes intended activation and access
declarations. Use execution tests to verify handler authorization,
transaction behavior, data isolation, retries, and error handling. The
[rule model](rules.md) describes how observed
facts, unavailable evidence and violations are reported.
