# Using MonoAtlas

MonoAtlas analyzes a repository against its declared architecture and quality
policy. Install the CLI in the repository being checked, initialize its
configuration, then run checks from the repository root.

```bash
npm install --save-dev @monoatlas/cli
npm exec --no -- matlas init
npm exec --no -- matlas check
```

For pnpm, use `pnpm exec matlas <command>`. The executable is the
`@monoatlas/cli` package. Reusable analysis is provided by
`@monoatlas/analyzer`. See [repository architecture](architecture.md) for
package responsibilities and dependency boundaries.

Run `matlas --version` on its own to print the installed CLI package version.
It works outside a repository and skips configuration loading and analysis.

### Working with a local CLI build

To try an unreleased pair, build the MonoAtlas checkout, pack both workspaces
and install the two archives together in the consumer. Use an empty directory
for the archives. The CLI depends on the matching analyzer version.

```bash
# From the MonoAtlas checkout
npm ci
npm run build:packages
archives=$(mktemp -d)
npm pack --workspace @monoatlas/analyzer --workspace @monoatlas/cli --pack-destination "$archives"
# From the consumer root
cd /path/to/consumer
npm install --save-dev "$archives"/monoatlas-{analyzer,cli}-*.tgz
npm exec --no -- matlas check
```

For a quick run from the consumer root, use
`node ../monoatlas-analyzer/packages/cli/bin/matlas.js check` after building
the adjacent checkout. An installed `matlas` on `PATH` also runs against the
current directory. Check which executable the shell selects with
`command -v matlas`. The external tool supplies its own Node coverage converter.
The consumer still supplies project tools such as Vitest and Playwright.

A dependency such as `file:../monoatlas-analyzer/packages/cli` declares a
directory link. Workspace discovery expects that directory to have an owner
inside the repository and rejects an external target even if npm installed
the executable successfully. An existing local tarball is a package archive
and can be installed from outside the checkout.

## Configuration

The consumer-owned configuration lives at `.monoatlas/config.yaml`. Run
`matlas init` to create missing scaffold files while preserving existing
files. Use `matlas init --proposal` to inspect a read-only workspace
adoption proposal before making configuration decisions. Run
`matlas config --proposal` to display and validate the declared and resolved
configuration.

Analysis requires complete effective architecture. New repositories use
`architectureVersion: 4`. The root `.monoatlas/config.yaml` declares
`defaults.react-client`, `defaults.node-server` and `defaults.package`.
Owner settings can inherit from their profile, and units can inherit from the
profile and owner templates. Name each React feature, Node module and
feature-layered package feature explicitly. An entry such as `catalog: {}`
inherits its template. A local `false` overrides an inherited `true`.
List and object choices replace the whole value. Required choices must be
present after resolution. Disabled extensions can leave their inactive
parameters unset. The root profile defaults list every choice available in
that scope, with `null` for choices with no configured value. Owner templates,
named features and modules declare only their overrides. Omit a setting in an
owner template to inherit it from the profile. Use `false` to explicitly clear
an inherited server or package `portable` configuration or package feature
`ports-and-adapters-layout`.

### Configuration files

The root includes an index for each owner collection. For example,
`applications: !include config/applications.yaml` includes the application
index, whose `web: !include config/applications/web.yaml` entry names the
owner file. Packages follow the same convention under `config/packages/`.
Other declared groups each have a direct include, and may reference
additional fragments. Includes are relative to `.monoatlas/`. Version
fields are followed by the includes and then `defaults`. In an owner file,
place `featureDefaults` or `moduleDefaults`
after the architecture metadata and before extensions, decisions and unit
declarations. Both `matlas check` and `matlas config layout` reject invalid v4
declarations and include layouts. `matlas config layout` also checks the list
of profile defaults, sparse owner templates and section order. `matlas sync` brings existing v4
files into this layout while reconciling discovered tooling metadata.

```bash
matlas config --proposal
matlas config resolve --application web --feature seed-design --format text
matlas config resolve --package analyzer --format json --full
matlas config layout
```

`config resolve` reports the effective value, activity, declaration source and
the local edit path. Omit the unit flags to see owner settings and the unit
template. Use `--module` for a Node server module. In a file-free Explorer
design the source is a logical declaration path.

For a reviewed local pin or a reset to inheritance, supply a JSON request to
`matlas plan` with `kind: "edit-architecture-choice"`. For example, the
following request pins one feature's UI choice. Use `action: "inherit"` and
omit `value` to remove that local choice. Set `target` to an owner with
`scope: "template"` or to `{ "profile": "react-client", "scope": "template" }`
to change a template and review its affected recipients.

```json
{
  "kind": "edit-architecture-choice",
  "edit": {
    "target": { "owner": { "kind": "application", "id": "web" }, "scope": "feature", "unit": "seed-design" },
    "choice": "decisions",
    "id": "ui-local-state",
    "action": "set",
    "value": "components-and-hooks"
  }
}
```

### Migrating an existing repository

Readers accept earlier architectures. Preview an explicit upgrade and
review the file changes and the new sources of inherited settings. Keep
the original root and fragments together in version control.

```bash
matlas config migrate --to 4 --format json --full
matlas config migrate --to 4 --apply
matlas config layout
matlas check
```

The migration verifies the effective model and refuses conflicting
destinations. It expands supported local aliases and transfers comments
with moved declarations. A second migration returns an empty plan.
For files already on v4, the same command lists missing profile defaults,
removes owner template placeholders and orders the sections while preserving
the effective configuration.
After an interrupted write, run `matlas config migrate --to 4 --recover`.
Recovery checks for later edits before restoring files. After a successful
migration, use your version-control snapshot to roll back the configuration.
`matlas config migrate` without `--to` retains the historical split of inline
groups on older versions.

## Package ports and adapters

For an existing layered package, use `matlas options --owner package:money`
to inspect the available layouts. The following change request targets only
the package named `money`. Save it as `ports.json` and run
`matlas plan ports.json` to review the configuration update and migration tasks.

```json
{
  "kind": "configure-ports-and-adapters",
  "scope": { "kind": "package", "packageId": "money" },
  "extensions": { "ports-and-adapters": true },
  "decisions": { "ports-and-adapters-layout": "directional" }
}
```

For a `feature-layered` package, add `"feature": "invoicing"` to the
`scope` object to configure only the declared `invoicing` feature.
Each feature has its own `index.ts`. Declare any additional named entries in
`architecture.features.invoicing.decisions.public-entries`. See the
[package layout example](architecture.md#package-layouts-and-ports).

The plan preserves source files and imports. Review which contracts belong in
`application/ports/in` or `application/ports/out`, place implementations in
the matching `infrastructure/adapters` directories, and wire dependencies in
composition. Use your own layer directory names. Set the extension to
`false` and the layout decision to `null` to disable these checks.

Run `matlas check --owner package:money` to verify the result.
`matlas inspect <path>` shows declared boundaries and rule applications.
`matlas context <path>` shows recognized operations, adapters and bindings.

## Command groups

Run `matlas --help` or `matlas help <topic>` for command-specific syntax.

| Purpose | Commands |
| --- | --- |
| Check and inspect | `watch`, `check`, `lint`, `repo`, `typecheck`, `dead-code`, `inspect`, `options`, `context`, `directories` |
| Rule catalog | `rules`, `inspect-rule` |
| Setup and configuration | `init`, `config`, `sync`, `seed` |
| Plan and apply architecture changes | `plan`, `validate-plan`, `apply`, `recover-plan` |
| Testing evidence | `tests inspect`, `tests discover`, `tests run`, `tests verify`, `tests import` |
| Read reports | `report`, `review` |

Use `matlas help verify`, `matlas help explore`, `matlas help policy`,
`matlas help change`, and `matlas help setup` for grouped help.

`matlas check` runs enabled static architecture, structure, and code-quality
checks. Run behavior tests through the separately declared testing system
using `matlas tests run`.
See the [testing guide](testing.md) for test ownership, supported operations,
and evidence semantics.

For an architecture explanation at a path, run `matlas inspect <path>`.
Use `matlas options <path>` to inspect available architecture choices and
`matlas context <path>` or `matlas context --symbol <name>` to see code
ownership, consumers, and verification targets. These commands expose the
declared model and observed repository facts. A symbol query follows named
aliases and star re-exports that carry a reachable name. A star re-export
does not forward the default export. Path queries include direct file
relationships regardless of the symbol selected in a separate query.

For an overloaded TypeScript function, `context --symbol` reports the
implementation location and lists its signatures in source order. Each
entry in `/declaration/overloads` has the signature text, line and column
in the same file. Use `--select /declaration/overloads` for the complete
list. This syntax check groups consecutive declarations with the same
name and export modifiers immediately before their implementation in one
scope. It leaves ambient signatures and separate implementations distinct.
Supply a file path or namespace-qualified name to narrow ambiguous matches.

In `context --format json`, `/owner` describes architectural ownership.
Read `/verification/testing/owner` and `/verification/testing/status` for the
testing declaration. For repository and technical tests these can identify
an owner even when the path has no application or package. A suite with
`linked-test` provenance has a selected executable test. An `owner-candidate`
belongs to the owner. Check execution separately with `matlas tests verify`.

Use `matlas directories --owner application:api` to list the directories
declared by an existing Node server. The JSON result includes its architecture
and custom routes. This is a read-only projection. Generating source still
requires a supported runtime template for each route.

For application-owned HTTP decisions, select the qualified owner explicitly.
`matlas options --owner application:api` lists its HTTP options and can
preview a single typed change with `--set 'rateLimit={"max":100,"timeWindowMs":60000}'`.
Use `--set 'rateLimit=null'` to preview disabling it. The command does not write
configuration. `matlas decisions --schema --profile node-server` prints the
profile schema, and `matlas config --proposal` validates the complete
repository declaration.

## Local analysis cache

`matlas context`, `matlas check` and `matlas typecheck` use
`.monoatlas/.cache/analysis.sqlite` by default. The file is generated locally
and excluded from the workspace inventory and Git. Run these commands from a
configured repository.

```bash
matlas watch
matlas watch --check
matlas check --format json --select /performance/cache
MONOATLAS_ANALYSIS_CACHE=off matlas check
```

Run one watcher per checkout in a separate terminal or as a background job.
Stop it with Ctrl+C or SIGTERM. The parent watches directories. It launches
one short-lived child at startup and after 300 ms without a new event.
Each burst logs the number of distinct changed paths. Saving one file several
times counts once within that burst. Renaming a file can produce two paths.
Bursts during an active refresh share one pending refresh. A settled
burst requests cancellation of obsolete background indexing. With
`--check`, the current check finishes before the next refresh starts.

The default child publishes the context index first. It then prepares
the dependency graph and compiler observations of type consumers for
on-demand checks. Both stages validate the checkout before publication.
The first build can take longer while TypeScript reads all projects.
After a source edit, unchanged modules keep their import relationships
when the resolver layout and file lookups still match. The graph can reuse
public package contracts when the resolved inputs, including emitted
declarations and workspace links, are unchanged.
No rule checks are run by default.

Add `--check` to run a full check after context indexing, including the
repository's configured tools and extensions. Use this only in a trusted checkout. That check uses the same
worker pool policy as a foreground check. Watch skips `.git`, `.codegraph`,
`.cache`, `node_modules`, `test-results` and `playwright-report`. It observes
changes to included YAML files. If directory watchers are unavailable,
the parent scans file metadata once per second.

Each command validates its own inputs and can use committed SQLite entries
while a refresh is running. On a miss it can do the same work concurrently.
SQLite serializes publication in short transactions. A change during a
cold index build discards the pending generation and retries once. A check
that detects changing inputs reports `stale` and discards pending writes.

### Automatic check resources

With no flags, check leaves one logical CPU free when possible and budgets
the smaller of 60% of the memory available to the process and 50% of total
memory under the host or container limit. The automatic budget reserves at
least 1024 MiB. The automatic heap limit per worker is the smaller of
3072 MiB and the entire budget. Even a single selected package may require a
TypeScript index across all consumer projects. For example, a 6144 MiB budget
allows two automatic slots on a host with enough CPUs. Each supplied flag
overrides its own setting. If a single worker cannot fit, `invalid-execution`
reports both sizes in MiB. Check available host memory before increasing
`--memory-budget`. Lowering `--worker-memory` can cause a heap failure.
The pool admits at most the requested worker count and the number of
whole slots that fit the budget. The budget governs worker reservations.
Native tools and subprocesses can consume additional memory. Concurrent
commands each size their own pool.

```bash
matlas check --select /performance/resources
matlas check --workers 4 --memory-budget 6144 --worker-memory 1024
```

The resources report includes the detected host limits, the fields selected
automatically, the maximum concurrent workers and the number of tasks
scheduled after cache lookups. A fully cached check starts no provider workers.

Path and symbol queries share the inventory and a resolved index of
declarations, imports, re-exports and test consumers. Edits can reuse parsed
facts for unchanged files and previous resolutions when candidate paths,
installation probes, manifests, project membership and resolver settings
still agree. The check also caches the workspace graph and complete provider
outputs, including diagnostics and execution records. A cache hit reuses the
original observations, including limited scopes and explicit unknowns. It
does not extend rule coverage. Failed or timed-out jobs are never reused.
For example, a static test policy can report an unresolved write target,
and package lint can report an unsupported Oxlint project selection.
These limits remain visible on a cache hit.

Check stores inferred port types per TypeScript project. Before reusing
them and again before publishing the report, it verifies the compiler's
file reads, directory listings, resolved paths and existence checks,
including missing files. An edit outside those inputs can leave the
project's observations reusable.

When redirecting text output to a regular file, the CLI delays the resource
banner until analysis finishes so its changing memory estimate cannot
invalidate the checkout snapshot. Client lint and native
checks (including type locality) are separate tasks.

For a full built-in check, an edit to an existing module refreshes its import
edges and the affected project and owner results. Package checks also track
which files in other projects consume their types. Client lint can inspect
a changed module and its transitive importers, keeping earlier findings
for unaffected files when execution coverage matches. Changes to file
membership, configuration, installation or global declarations can require
broader work. Knip and system checks still use checkout-wide inputs.
The report's performance.resources.scheduled counts provider tasks started
after cache lookup. A task may inspect only part of its previous file set.

### Diagnosing changing inputs

If a check cannot establish stable inputs, read `freshness.causes` in JSON
or the input freshness line in text. The list identifies failed comparisons.
A single edit can affect multiple comparisons. The workspace fingerprint
covers selected sources (`source`), and the extended fingerprint also
includes observed dependencies (`observed-dependency`). Other causes include
semantic compiler observations (`semantic`), tools (`toolchain`), file
selection (`selection`), and verification failures (`verification` or
`cache-verification`). Aggregate comparisons report `path: null` when they
cannot identify an individual file. They expose no file contents or
environment values.

If the toolchain changed and both measurements are available, the text
report prints the original and observed fingerprints. In JSON, compare
`freshness.toolchainFingerprint` with `freshness.observedToolchainFingerprint`.
When using linked packages, let any build of the analyzer and CLI finish
before repeating the check. A fingerprint identifies the measured set of
tools. It cannot identify which file changed.

Provider cache checks also compare the checkout snapshot (`cache-input`),
installed dependencies (`installation`) and declared dynamic inputs
(`dynamic-input`). An ignored file such as `tmp/run.log` can still be read
by a tool, its configuration or an extension. Without a complete record of
those reads, a provider snapshot includes such assets even when the workspace
fingerprint remains unchanged. Write live logs outside the checkout to avoid
invalidating the run. Pending cache entries are discarded when verification
fails.

Repository extension checks run every time. For custom ESLint extensions and
executable Knip configs, the affected tasks are reusable only if the
repository declares that their inputs are confined to the checkout, installed
packages and environment. Set `"monoatlasCacheInputs": "repository"` in
`.monoatlas/package.json` or set `MONOATLAS_CACHE_DYNAMIC=repository` for the
process. Do not opt in for time-dependent, network-dependent or external
inputs. The cache stores a digest of the environment for these tasks.
With the manifest declaration, you may also list the environment variables
read by the extensions in `"monoatlasCacheEnvironment": ["MY_FLAG"]`.
Omit the list to include the full environment. `NODE_ENV`, `NODE_OPTIONS`,
`NODE_PATH`, `PATH` and `CI` are always included.

Set `MONOATLAS_ANALYSIS_CACHE` to an absolute directory outside the checkout
to relocate the database and syntax facts. For a single check use
`--analysis-cache DIR`. Set the environment variable to `off` to bypass
persistent analysis entries. `MONOATLAS_TYPECHECK_CACHE` independently
controls compiler build information. To reset local analysis state, stop the
watcher and active analyses and remove `analysis.sqlite` and its SQLite
sidecars. Missing or invalid entries are recomputed. An unavailable database
falls back to normal analysis. Compressed entries have a shared 256 MiB
retention budget. SQLite may retain free pages for future writes.

## Results and exit status

Commands return text or structured JSON. Use `--format json` when a command
supports format selection. For a complete JSON result, use `--full` or save it
to a new path with `--output FILE`. Read a saved result with `matlas report
FILE`. Large results can be selected and paged with `--select POINTER`,
`--offset N`, and `--limit N`. Run `matlas help output` for details.

An analysis can complete successfully while reporting violations. Review
diagnostics together with execution records and coverage. Configuration or
execution errors, unresolved rules, and partial evidence have distinct result
statuses. Use `matlas inspect` and `matlas inspect-rule` to understand the
applicable requirement and its repair guidance. The [rule guide](rules.md)
describes activation, controls, and execution evidence.

### Comparing completed paths

`matlas review BEFORE.json AFTER.json` reports the number of shared and
added rule/path pairs and lists paths that lost a completed record. The JSON
field `verification.completedRulePaths` is available when both reports supply
execution records. It counts each explicit pair once across owners and
executors. The text view shows up to five losses. Read `lost` for the full list.

A completed record can still have limited coverage or exceptions. Review the
original scopes before drawing conclusions about a finding. Changes to the
analyzer version or source fingerprint also make directional findings
uncertain, even when all paths are shared.

The `verification.completedRulePathsByOwner` breakdown compares each owner's
explicit rule/path pairs. A testing reference such as `package:domain` and
the corresponding package owner share a count, even if its workspace ID
changes. Moving a file loses the old pair and adds the new
one. Reassigning the same path loses a pair under the previous owner and
adds one under the new owner. Distinct features within a package retain
their own counts. Records without usable ownership are counted
separately. Check the unknown execution and binding counts alongside these
totals. An unavailable binding graph cannot establish a count of zero.

A missing or changed toolchain fingerprint makes the overall findings
`partial`. All introduced and resolved counts are uncertain in that case.
`freshness.toolchain` separates recorded version and location differences
when both descriptions are available. A change of installation path alone
can affect the fingerprint. The comparison retains shared pairs and reports
analyzer changes and stale inputs separately. To attribute a disappearing
diagnostic to a repair, rerun both revisions with the same tools and scope.

## Seed a project

Run the seed from the target directory. The default profile produces a React
and Vite client. Preview the files before generating them.

```bash
matlas seed --feature orders --dry-run
matlas seed --feature orders
npm install
npx playwright install chromium
npm run dev
```

The seed writes source, package manifests, tool configuration, and the resolved
MonoAtlas declaration. It stops on conflicting files. Dependency installation
is a separate step. Use `--profile node-server` for a Node server or
`--profile full-system` for a React client, Fastify API, and shared packages.
`--list-presets` lists versioned project recipes. `--design FILE` accepts
a complete design exported from the desktop client or built with the analyzer.
Use the [runtime guide](runtime.md) for the generated server and system contracts.
Direct design envelopes are React `monoatlas.seed-design/v2`, Node server
`monoatlas.server-seed-design/v2`, and Notes
`monoatlas.system-seed-design/v3`. Profile code uses private profile
projections. Generated YAML uses the v4 defaults and owner layout. A design
that preserves v4 declarations uses `monoatlas.repository-design/v3`. The React transport is declared in the
application's `architecture.decisions.transport`; Node server HTTP and module
choices are declared in `architecture.extensions.http` and
`architecture.modules`, with the module directory at
`architecture.directories.modules`. Package architecture uses the same
owner-level split between extensions and decisions.

### Custom workspaces and starters

The full-system v3 design is the Notes example. List the available recipes
with `matlas seed --list-presets`, including Inventory in
`warehouse-management@1`. For independent React and server applications
with your own modules and packages, start from the
[custom repository design](../../examples/custom-system.design.json).
It declares a sessions client and API plus a contracts package. Run these
commands in an empty target directory, adjusting the path to the checkout.

```bash
design=../monoatlas-analyzer/examples/custom-system.design.json
matlas seed --design "$design" --dry-run
matlas seed --design "$design"
```

To customize the example, edit its `config` value, call
`createRepositoryDesign(config)` from `@monoatlas/analyzer/architecture`
and serialize the returned design with its new fingerprint. This composes
the workspaces and their build and test scaffolding. Implement the business
operations that connect them in the generated applications.

For a React seed, `selection.storage` can override `selection.starters` by
feature. For example, pass `selection: { starters: true, storage: [{ owner:
"sessions", enabled: false }] }` to `createSeedDesign` to omit the sessions
storage starter. Other features inherit the global choice. The setting
does not change port declarations, UI or example selection.

## Configure package features

In Explorer, select a package, open **Project**, then **Package contract** and choose
**Feature-first**. Enter comma-separated feature names and select **Off**,
**Flat** or **Directional** for each. The design tree shows the resulting
paths. See the [package configuration example](architecture.md#package-layouts-and-ports)
for the corresponding YAML. A package can keep a single set of layers
by choosing **Layered**.

For a new package, `matlas help plan add-package` describes the blueprint
request. Supply `policy.enabled: true`, `policy.layout: "layered"` and a
`policy.features` mapping. Each entry supplies `portsAndAdapters` and
`portsAndAdaptersLayout`. The generator suggests paths under
`src/features/{feature}`. Set `examples` to `false` to omit example sources.

To change an existing feature, use a `configure-ports-and-adapters` request
like the following. Omit `feature` for a package with one set of layers.

```json
{
  "kind": "configure-ports-and-adapters",
  "scope": { "kind": "package", "packageId": "commerce", "feature": "orders" },
  "extensions": { "ports-and-adapters": true },
  "decisions": { "ports-and-adapters-layout": "directional" }
}
```

Review the plan's manual tasks before applying it. The change updates the
selected configuration and preserves existing files and imports. To disable
the checks, supply `false` and `null` respectively. Verify the resulting
scope with `matlas inspect packages/commerce/src/features/orders/application`
and run `matlas check --owner commerce`.

## Plan an HTTP option change

Create a `configure-server` request for the target application, identify its
workspace, and include the complete server architecture required by the plan
schema. In repository YAML, HTTP choices belong under
`applications.<id>.architecture.extensions.http.decisions`; for example,
`rate-limit` accepts `max` and `timeWindowMs`, and a disabled nullable choice
is `null`. Save the plan, inspect its operations and manual tasks, then
validate and apply it through the normal journaled workflow. The planner can
update a generated HTTP registration block and its dependencies when the
existing source matches the declared options. It also checks affected
generated test fixtures. Custom registrations, unrecognized fixtures and
changes to the OpenAPI exporter artifact or lifecycle produce manual tasks.

Use qualified owner selectors when a repository contains multiple applications
or packages. For example, `matlas check --owner application:api` selects a
server application, while `matlas check --owner package:api` selects a
package that happens to use the same local ID.

## Planning changes

`matlas plan` describes a supported architecture change before any source
write. The [workflow guide](workflow.md) covers requests, validation, explicit
application, and recovery after an interrupted or failed verification.

## Web workspace

The desktop web client edits and previews the same architecture design used by
the CLI. Its local workspace can run CLI operations and display their results.
The Structure and Rules pages also support static hosting. The local server
serves built assets and invokes the Node CLI. Use the web client when editing a
design visually, then export its complete configuration or seed design for
review and use in the repository.

### Architecture Explorer

Run `npm run dev` from the repository root. Open the printed address
in a browser window at least 1366 pixels wide. The first visit starts with an
editable Orders project. Designs are saved in that browser at that address.
Use **Export design JSON** to move a design between browsers or ports.

- **New project** creates a separate design. Choose **Add application or package**,
  **POS/WMS full-system example**, or **Import design JSON**.
- **Structure → Add workspace** adds a React client, Node server, or package.
  Select a client in **Scope** and open **Project** to add a feature. Enter
  its name and choose **Add feature**.
- **Full system example** offers to replace the current design. Use a new
  project to keep both. The example includes checkout, inventory, an API,
  and contracts and core packages.
- **Configure** opens a second panel. **Policy effects** shows how a choice
  relates to checks and locations. **Contract changes** compares edits made
  in this session. **Learn** provides a separate sandbox for trying changes.
- **Rule library** shows the reason, repair, configuration and technical
  details for each rule. Select a linked path to return to the project.
  A linked location describes the design. Run a check to obtain findings.
- **Seed output → Preview seed → Download seed ZIP** exports the generated
  files for every workspace, including empty directories. Choose **Seed settings**
  in the preview to configure starter files and examples. **Download design
  JSON** saves the inputs for a later import.

To run the CLI from **Operations**, build Explorer and serve it against the
intended repository. For a new seed, choose an empty destination directory.

```sh
npm run build:web
npm run workspace:web -- --root /path/to/repository
```

Open the server address. From **Preview seed**, choose **Open in Operations**
and run the dry run first. Check the destination and result, clear **--dry-run**,
then choose **Review and run** and **Confirm and run** to write the files.

### Follow an analysis

Operations uses the local server to observe one `check`, `lint`, `repo`, `typecheck` or `dead-code` invocation. Commands that write files, watch mode and older CLIs keep the output view. The process exit code and the analysis summary are separate. A completed analysis can report findings and exit with code 1. If the summary is missing, use the captured output and treat coverage as unknown.

A request ID allows Operations to look up an admitted command after a lost response. History is local to the running server and expires with the command. If the server restarts or forgets the request, verify the state of the repository before starting another operation. Cancellation can take time while providers close. A cancellation request made after report commitment cannot undo the report.

For a standalone command, set `MONOATLAS_RUN_TRACE=1` for that invocation. Eligible commands write newline-delimited events in the user's state directory under `monoatlas/run-traces`. Each trace is limited to 10 MiB. The ten newest closed traces are retained. The trace contains opaque references. Gaps indicate missing history. Opening a trace locally displays historical observations without invoking repository tools.

Programmatic callers can supply `onRunEvent` to `analyzeRepository`. Return promptly because callbacks share the event loop. The browser-safe `@monoatlas/analyzer/run-events` entry exposes parsers and filters for recorded events. Event delivery is optional and bounded, and the v2 report remains the source of the command result.

### Lint or fix specific files

Use one `--owner`, `--eslint-only` and a literal `--file` for each source
path. Run the command from the repository root.

```bash
matlas lint --owner application:client --eslint-only --file client/src/app/main.ts
matlas lint --owner application:client --eslint-only --file client/src/app/main.ts --file client/src/app/routes.ts --fix
```

The files must belong to the selected workspace. Globs, ignored paths,
symlinks and paths outside the repository are rejected. Before writing,
MonoAtlas checks that ESLint covers every requested file. It then applies
fixes to the selected files and analyzes them again. The report describes
partial coverage. Use the full owner check to verify architecture and
other source rules.

If an ESLint worker runs out of heap, check the stage, owner and memory
limit in the analysis errors. A failed worker can leave the diagnostic
count at zero. Its missing results leave coverage incomplete.

### Inspect UI policy execution

Declare the desired UI decisions explicitly as described in the
[architecture guide](architecture.md#ui-presentation-and-style-decisions).
Use `matlas inspect <path>`, `matlas inspect-rule STYLE-007`, and
`matlas check --format json --full` to examine the application, rule metadata,
findings, execution and unknown coverage. `matlas check --checks-only` selects native checks for the lint portion;
`matlas lint --eslint-only` selects the lint channel. A scoped
`--owner` or `--affected PATH` run has a narrower selection than a full run, so
read its scope and coverage before drawing conclusions. A disabled rule, an
exception, an unavailable executor, and an unrecognized fact are distinct
states.

With React enabled and `ui-hooks: directory`, inspect shows the hook
placement and local state requirements throughout the applicable UI boundary,
including custom subdirectories. PLACEMENT-001 requires a recognized hook
declaration. STATE-011 depends on a recognized React state call and its
enclosing function. Inspection alone leaves execution at `not-run`.

Stylelint can be used as an optional consumer-owned stylesheet quality check
alongside MonoAtlas. Configure and run it independently for the consumer's
stylesheet syntax and conventions; it does not supply MonoAtlas owner, DOM
contract, or execution evidence.

Consumers may select conventions for `!important`, maximum selector specificity
and duplicate selectors with their own thresholds and exceptions. See the
[declaration-no-important](https://github.com/stylelint/stylelint/blob/main/lib/rules/declaration-no-important/README.md),
[selector-max-specificity](https://github.com/stylelint/stylelint/blob/main/lib/rules/selector-max-specificity/README.md)
and [no-duplicate-selectors](https://github.com/stylelint/stylelint/blob/main/lib/rules/no-duplicate-selectors/README.md)
rule documentation for configuration and supported cases.
