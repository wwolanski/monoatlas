# MonoAtlas Architecture

This document describes the current repository structure and the architecture model MonoAtlas analyzes. For consumer commands and configuration, see [Usage](usage.md). For system and server runtime behavior, see [Runtime](runtime.md). For the rule model, see [Rules and policies](rules.md).

## Repository discovery configuration

`tooling.respectGitignore` controls whether automatic repository discovery uses
the repository's `.gitignore` rules. New generated configurations declare
`true`; configurations that omit the optional field retain compatibility and
use an effective `true`. Set it to `false` to restore the prior discovery
scope. `tooling.ignores` remains a separate MonoAtlas exclusion list.

Repository selection uses the index of the actual Git worktree and applicable
`.gitignore` files, including ancestor and nested rules. Tracked files remain
candidates when a rule matches them. Local `.git/info/exclude` and user-global
excludes are outside the repository policy. A directory without Git metadata
uses the same case-sensitive pattern matcher with unavailable tracking facts.
Failed or inconsistent observations retain a conservative discovery scope and
prevent publication of current cached evidence.

Automatic discovery qualifies file subjects and directory candidates. Exact
declared entries, manifests, system artifacts and test inputs retain their
existence checks. Import and style resolution may observe additional ignored
dependencies, and TypeScript validates the full compiler projects and their
references. ESLint and Oxlint receive the selected file scope. Knip uses its
declared project and entry graph with `--no-gitignore` in the active selection
mode, filters file findings against repository selection, and retains unknown
graph coverage. Extensions can consume the optional selection context, and
runner-discovered tests retain their actual execution evidence.

Analysis reports expose `workspace.selection` and `coverage.selection`, with
policy and membership digests, status, rule and index paths, and counts of
observed candidates. `workspace.excluded` can represent a directory exclusion
without listing every descendant. `matlas inspect PATH` and `matlas context
PATH` provide an exact path decision, including applicable rule provenance.
Review uses selection evidence alongside execution coverage, and change plans
record both current selection freshness and predicted target visibility.

The repository cache incorporates selection identity at every freshness
checkpoint. Resolver, compiler, extension and runner inputs retain conservative
fingerprinting where their actual dependency scope is incomplete. Watch
refreshes rule and worktree index observations in batches and continues to
observe ignored paths that may supply real dependencies.

## Repository structure

The repository contains the following applications and packages.

- `packages/analyzer/` implements configuration, architecture and rule contracts, repository analysis, diagnostics, and seed generation. It exposes the root through `src/index.ts` and the supported subpaths through `src/public/`.
- `packages/cli/` provides the `matlas` command. It parses commands and presents analyzer results.
- `apps/web/` is the desktop client for seed design, rule guidance and repository operations. It owns its UI, browser storage adapters, tests and build. The client consumes public analyzer and CLI contracts.
- `packages/workspace-routes/` maps the canonical URLs to workspace documents.
- `apps/server/` is a separate TypeScript Node application that serves the local client.

Run `npm ci` and `npm run build:packages` before using the workspace packages directly. The build generates the run validators, compiles the analyzer, then compiles the CLI against its declarations. Both packages import and publish files from their own `dist`. The workspace checker resolves these addresses back to source. The production build emits declarations from strict TypeScript. The test projects check sources and tests without emitting files.

Shared workspace packages and root scripts provide routing, tooling, acceptance checks, and repository-wide validation. React belongs in the UI and its supporting code. Domain and tooling packages can use independent runtimes.

## Analyzer layers

The analyzer groups code by responsibility under `packages/analyzer/src/features/<feature>/`. Each feature owns the layers it uses. See the [analyzer development guide](../../packages/analyzer/ARCHITECTURE.md) for a feature map and a worked example. Every feature has an `index.ts`. Additional entries have an explicit list of allowed consumers and a browser or Node environment in the [entry matrix](../../.monoatlas/rules/architecture/feature-entries.js). A consumer must satisfy both the entry contract and the defining layer rules. Within a feature, import the defining module directly.

| Layer | Responsibility |
| --- | --- |
| `domain/` | Configuration, architecture, rule, diagnostic, and analysis contracts with their evaluators and validations. |
| `application/` | Use cases that load repository context, run analysis stages, inspect results, and construct seeds. |
| `infrastructure/` | Filesystem access, repository and module resolution, and adapters for external tools such as ESLint and Knip. |
| `composition/` | Wires use cases to adapters and builds configured application services. |
| `public/` | Thin supported package entry points and type declarations. |

Dependencies point inward toward domain contracts. Infrastructure adapters handle filesystem and tool access, collect facts, and translate provider output. Domain evaluators determine whether those facts satisfy a requirement. Composition selects the implementations used by application flows. CLI and web call the same analyzer services to resolve configuration and policy.

## Analysis flow

A repository command resolves and validates the consumer's declared configuration, discovers the relevant repository and workspace context, and selects analysis stages for the command and configuration. Stages run native checks or invoke configured tools. Adapters normalize findings and execution failures into the analysis result. Inspection commands expose contract and execution state without implying that an unrun check passed.

The repository model is the shared source for owner and scope resolution. Owners identify the repository, an application, a business unit, a package, or a technical workspace. Scopes identify where a declaration applies. Affected targets identify what the declaration can influence.

## Architecture of analyzed repositories

MonoAtlas represents declared architecture with versioned, serializable contracts. The architecture catalog defines decisions, options, roles, extension points, and policy effects. Consumer configuration supplies complete values for the selected profile. Resolvers build the effective reference architecture, including its nodes, boundaries, and effect instances.

A decision chooses an allowed architectural arrangement and its parameters. Extensions declare supported capabilities for a profile. Roles classify responsibilities at declared boundaries. Effects express constraints or permissions associated with those responsibilities. An effect has an owner and scope, and may refer to affected targets. The owner establishes responsibility; scope selects where it applies; `affects` names its impact targets.

The policy model resolves architecture references into complete boundaries and effects. Projections present those effects against visible nodes. Inspections evaluate a repository-relative path against the resolved model. Evaluators use declared context and recognized evidence. A path within an owner scope but outside every recognized responsibility remains unknown. A path outside the effect's scope is out of scope.

Policy reads describe declared constraints and their relationship to controls. During analysis, source adapters recognize imports, declarations, operations, and other supported evidence. Rule evaluators apply stable requirements to that evidence. Execution records show which checks ran.

Ports-and-adapters analysis can trace named imports through wildcard
re-exports, including at a workspace package entry. Conflicting declarations,
cycles, and unresolved export branches remain unknown. `API-003` governs
wildcard re-exports at public feature entrypoints.

## Canonical repository architecture YAML

New configurations use `architectureVersion: 4`. The entrypoint
`.monoatlas/config.yaml` contains the version fields and a `defaults` mapping
with the `react-client`, `node-server` and `package` profiles. Each owner has
a file named by its ID under `config/applications/` or `config/packages/`.
The corresponding index maps that ID to a direct `!include`.

`extensions` selects capabilities and `decisions` carries values. Owner
settings layer profile defaults with local choices. React features and
feature-layered package features layer profile `featureDefaults`, owner
`featureDefaults` and the named feature. Node modules use `moduleDefaults`
in the same way. An empty named unit inherits its template. A local
selection stays pinned until its declaration is removed. Values such as
lists and layer maps replace the entire choice. A disabled capability
masks its parameters and re-enabling it requires a complete compatible
selection. React presets take precedence over a template, and explicit
feature decisions can override a preset.

The resolver validates the abbreviated declaration and the complete
effective architecture. The choice source and local edit destination
accompany the projected model. Profiles still own their requirements
and effects when a choice comes from a shared template.

The main owner paths are:

| Owner | Canonical declaration paths |
| --- | --- |
| React application | `applications.<id>.architecture.extensions`, `applications.<id>.architecture.decisions`, and `applications.<id>.architecture.features.<feature>`; transport is `applications.<id>.architecture.decisions.transport`. |
| Node server application | `applications.<id>.architecture.extensions`, `applications.<id>.architecture.decisions`, `applications.<id>.architecture.directories.modules`, and `applications.<id>.architecture.modules.<module>`. HTTP decisions are under `applications.<id>.architecture.extensions.http.decisions`. |
| Package | `packages.<id>.architecture.extensions`, `packages.<id>.architecture.decisions` and, for feature-first packages, `packages.<id>.architecture.features.<feature>`. |

Node server applications use the same owner-level `extensions` and
`decisions` structure, with the module-directory path under
`architecture.directories.modules` and module declarations under
`architecture.modules`. HTTP is an extension with a Fastify engine. Its
choices use decision IDs such as `rate-limit`, `openapi-import`,
`openapi-export`, and `openapi-publication`. Logging, schedules and workers
are separate extensions and may be explicitly `null` when disabled. Module
storage is the `storage` decision under its module. The
`ports-and-adapters` extension is also scoped to a module, at
`architecture.modules.<module>.extensions.ports-and-adapters`.

React features, Node modules and layered packages can select `ports-and-adapters-layout` in
their decisions when the `ports-and-adapters` extension is enabled. The
`flat` layout uses `application/ports` and `infrastructure/adapters`. The
`directional` layout adds `in` and `out` boundaries under both directories.
Earlier feature and Node module declarations that enable the extension without
a layout use the flat contract. Each owner selects its own layout.

Inbound ports declare operations that application provides. Outbound ports
declare capabilities that application needs. Composition supplies the
inbound adapter with the application operation and supplies application
with the outbound implementation. Directory and starter presence remain
optional. Storage, HTTP and transport choices resolve their own requirements
using the selected owner layout.

Package architecture supports `source-lint`, `package-policy`, `public-imports`
and `ports-and-adapters` under `architecture.extensions`. The package's
`layout`, `layers`, `source-entrypoints`, `allowed-dependencies`, `contract`
and `ports-and-adapters-layout` choices live under `architecture.decisions`.

A package can enable ports and adapters when `package-policy` is true and
`layout` is `layered` or `feature-layered`. The package must explicitly select `flat` or
`directional` for `ports-and-adapters-layout`. A package with `layout: flat`
has no layer boundaries. A layered package with flat ports still has layers.
MonoAtlas appends `ports` to the declared application root and `adapters` to
the infrastructure root. It uses the declared composition root for wiring.
The package owns all three boundaries. Earlier package declarations that omit
both fields retain their existing policy with the extension inactive.

The [analyzer configuration](../../.monoatlas/config/packages/analyzer.yaml) uses the
directional layout for analysis, inspection, seed and testing. Its worker and
inspection observers use TypeScript port declarations and composition wiring.
The host application retains ownership of routing, HTTP registration and background process startup.

### Migrating owner declarations from version 2

Version 3 changes the root `architectureVersion`. The client and server profile
versions and the seed envelope versions keep their own numbering. Loading a
version 2 document preserves the earlier source-lint choice by copying
`package-policy` to `source-lint`. A disabled package policy therefore keeps
lint off until the owner opts in. To lint a flat package independently, set
`source-lint: true` and keep `package-policy: false`. The repository ESLint
switch still controls tool availability.

Before saving, compare the authored declaration with the original, including
any included YAML fragments. Keep the originals together to roll back.
New package decisions `facade` and `portable` start as
`null`. Server modules also declare `decisions.portable`. Corrected base
checks can report existing problems, including unhandled promises on servers
and re-exports of private package infrastructure.

Choose `portable` on a server module, a single layered package or an individual
feature in a package with repeated layers. Its `extensions` map records every
choice. Its `decisions` map supplies the parameters of the enabled modules.
For example, the following module selects XState without React.

```yaml
portable:
  extensions:
    backend-integration: false
    client-state: false
    server-cache: false
    ui-state: false
    workflow-state: true
    ui: false
    react: false
  decisions:
    workflow-engine: xstate
  sourceRoots: []
```

Layered scopes use the declared layer paths. For a flat package, supply
disjoint package-relative source directories in `sourceRoots` for library
checks that can run without layer roles. A browser or Node capability alone
does not select a library. A service consumer in `system.consumers` can set
`ownerKind: package` to identify a package by its owner ID.

### Package layouts and ports

The package owns its capabilities, public entrypoints, exports and dependency
policy. Choose `flat` for a package without role boundaries. Use `layered`
for a single set of roles and `feature-layered` for repeated roles in named
features. Existing `auto` policies still depend on observed role directories.

For `layered`, select ports and adapters on the package. For `feature-layered`,
declare at least one feature. All five layer paths must use the same parent
and a single `{feature}` segment. Choose the extension and layout independently
for each feature. Every feature exposes `index.ts`. If runtime or layer
isolation requires additional entry points, list their filenames under
`decisions.public-entries`. These internal API files grant no new package
exports. Use the defining module for imports within the same feature.
Here is a complete architecture block for a package with three features.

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

The orders feature owns `application/ports/{in,out}` and
`infrastructure/adapters/{in,out}` under `src/features/orders`. Payments
uses `application/ports` and `infrastructure/adapters`. Pricing still has
layer boundaries. Only named, enabled features activate port requirements.
Existing `layered` templates continue to recognize roles for matching
directories without activating the additional feature-entry rules. Nested workspaces retain their own ownership.

Checks resolve each feature separately. Adapter privacy checks cover imports
from the rest of the package, including sibling features. Public signatures
are checked at feature entries for `feature-layered` and at package entries for
package-wide ports. These
checks use static imports and supported TypeScript or JSDoc declarations.
They cannot establish runtime wiring. Unsupported or unresolved declarations
are reported separately. All source files in the selected ports and adapters
directories, including nested helpers, are subject to `STRUCTURE-009` and
`STRUCTURE-010`.

Readers retain compatibility with historical repository configuration
shapes. The checked-in `.monoatlas/config.yaml`, seeds and new scaffolds use
the v4 owner files and profiles. A top-level
application's feature or module membership is inferred from its
`architecture.features` or `architecture.modules` map.

The web design envelope `monoatlas.repository-design/v3` preserves v4 choices,
including explicit overrides equal to their template. Existing design envelopes
remain readable. Direct seed inputs use
profile-specific public envelopes: React `monoatlas.seed-design/v2`, Node
server `monoatlas.server-seed-design/v2`, and Notes
`monoatlas.system-seed-design/v3`. Profile code uses private projections of
these envelopes; those projections are not repository YAML. CLI and web
resolve the same canonical architecture through the public repository-model
APIs.

## Architecture decision and evidence sources

The architecture contract is assembled from several explicit registries. They describe separate parts of the same analysis flow.

| Contract | Source of truth | Responsibility |
| --- | --- | --- |
| Profiles, modules, extensions, decisions, presets and their options | `packages/analyzer/src/features/architecture/domain/decision-catalog.json`, loaded and validated by `decisions.ts` | Declares which choices a profile supports and the parameters attached to them. |
| Policy effect definitions and their rule associations | `packages/analyzer/src/features/architecture/domain/policy-effect-definitions.ts`, `policy-effect-metadata.ts` and the catalog's `policyEffects` section | Describes the architectural constraint or permission, its owner module, scope, affected targets and associated requirements. |
| Requirement meaning, repair and recognition limits | `packages/analyzer/src/features/rules/domain/registry/` | Defines stable public rule IDs and diagnostic contracts. Architecture rules are grouped under `registry/architecture/`. |
| Requirement activation from declared server and system contracts | `fastify-contract.ts`, `server-runtime-contract.ts`, `system-rule-applications.ts` and package contract graph modules in `features/architecture/domain/` | Turns owner-qualified declarations into rule applications with targets, parameters and origins. |
| Fact recognition and evaluation | Repository adapters under `features/repository/infrastructure/adapters/out/` and domain evaluators under `features/architecture/domain/` | Recognizes supported code or manifest forms, then evaluates the recognized facts against the declared application. Unsupported forms remain unresolved where the adapter cannot establish a fact. |
| Available analysis stages and executors | `packages/analyzer/src/features/analysis/application/stages.ts` | Maps public rule IDs to a provider, integration, command stage and executor selection. A declaration of an executor does not establish that it ran. |
| Rule application identity and controls | `packages/analyzer/src/features/rules/domain/rule-applications.ts` and `rule-controls.ts` | Combines equivalent sources, detects conflicting parameters, applies owner controls and exceptions, and records the initial execution state. |

The resolver and inspection APIs describe requirements before execution. `check` adds observations from selected adapters and records execution coverage. Test execution has its own declarations and evidence model in `testing-system.ts` and `test-evidence.ts`. A static finding, an unavailable or unrecognized fact, a skipped rule and a behavior-test result therefore come from distinct sources and should be read with their owner and scope.

For example, Fastify route declarations activate HTTP requirements through `fastify-contract.ts`; the `HTTP-*` definitions specify what each requirement means; the `server-architecture` analysis stage selects the native checker; and the Fastify fact collector limits which source patterns can establish a registration. The system contract follows the same separation through `system-rule-applications.ts` and the `system-contract` stage. Cross-profile effects and decisions are resolved through the shared policy-effect APIs, while profile-specific modules supply their own definitions and roles.

The public architecture entry point exports the supported decision, option, inspection and repository-model APIs. Web and CLI presentation should consume those APIs instead of treating presentation lists or generator toggles as authoritative architecture declarations.

## Change boundaries

Keep shared resolution and evaluation in the analyzer when both CLI and web need the same semantics. Keep provider-specific parsing in its adapter. Keep UI presentation in the web client and command presentation in the CLI. Add supported package exports through `public/` and validate them from a consumer context when changing the public contract.

For feature-level and server structure, follow the configured profile's declared layer and role model. In the analyzer, preserve the `domain/`, `application/`, `infrastructure/`, `composition/`, and `public/` dependency direction. Architecture checks are backed by the current `.monoatlas/config` and rule registry. This document describes the intended boundaries, while the checker and its evidence determine whether a concrete repository satisfies them.

### UI presentation and style decisions

UI policies are optional decisions in the owning architecture scope.
For a React client, place them in `applications.<id>.architecture.decisions`
or a feature's `architecture.features.<feature>.decisions`. For a package or
package feature, place UI decisions in its `decisions.portable.decisions` and
explicitly enable `portable.extensions.ui`. The separate
`typed-switch-exhaustiveness` decision belongs to the owner's base decisions.
An absent or null decision does not activate a requirement; enabling a rule
control alone does not provide the missing decision. Each selected structured
decision requires every field, including explicitly empty lists and false flags.

For example, the following is a complete **decision value**, to be placed under
`architecture.decisions.ui-style-integrity` on a React client. It selects CSS
Module export checks and custom-property checks, and leaves the other options
unselected:

```yaml
moduleExports:
  semantics: css-modules
  exportConvention: as-is
  importBindings: default
customProperties:
  styleSources: []
  externalSupplies: []
behavioralSelectors: false
unusedPrivateExports: false
cascadeConflicts: false
inventoryAudit: false
```

`moduleExports` or `customProperties` may instead be `null`; selecting unused
exports or cascade conflicts requires `moduleExports`. The optional
`ui-dom-contracts` decision has an `enforce` object with all six boolean fields
`readAttributes`, `readCustomProperties`, `readContainers`, `writeAttributes`,
`writeCustomProperties`, and `writeContainers`, plus `definitions` and
`external` lists. `ui-presentation-policy` declares `affects` and `signals`;
`ui-host-preferences` declares `affects`, `keys`, and `sinks`. Scope entries
identify an existing qualified `owner` and nonempty `paths` relative to that
owner's root. Qualified IDs are `application:<id>`,
`business-unit:<application>:<unit>`, and `package:<id>[:<feature>]`. The
declaration owner, target scope and affected consumers are separate concepts. Consult `matlas options <path> --format json --full` and inspection for the
complete shapes and selected owner context before writing a declaration.

For example, the following complete `ui-dom-contracts` value selects only
attribute reads and writes for this owner. An empty catalog declares no shared
contracts; add explicit definitions and permissions for names that cross owner
boundaries:

```yaml
enforce:
  readAttributes: true
  readCustomProperties: false
  readContainers: false
  writeAttributes: true
  writeCustomProperties: false
  writeContainers: false
definitions: []
external: []
```

The analyzer exports `getUiPresentationDecisionOptions()` for the complete
schemas and example values, including presentation signals and host preferences.
Examples containing owner IDs must be adapted to the consumer repository.
