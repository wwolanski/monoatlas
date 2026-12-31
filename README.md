<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/img/monoatlas-dark.png">
    <img src="./assets/img/monoatlas-light.png" width="342" alt="MonoAtlas">
  </picture>
</h1>

<p align="center">
  <a href="https://github.com/wwolanski/monoatlas/actions/workflows/continuous-integration.yml"><img alt="CI/CD" src="https://img.shields.io/github/actions/workflow/status/wwolanski/monoatlas/continuous-integration.yml?branch=master&amp;label=CI%2FCD&amp;logo=githubactions&amp;logoColor=white&amp;labelColor=343449"></a>
  <a href="https://github.com/wwolanski/monoatlas/actions/workflows/continuous-integration.yml?query=branch%3Amaster"><img alt="Analyzer coverage" src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fwwolanski%2Fmonoatlas%2Fcoverage-badge%2Fcoverage.json&amp;labelColor=343449"></a>
  <a href="./LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6256ce?labelColor=343449"></a>
  <a href="https://github.com/wwolanski/monoatlas/releases/latest"><img alt="MonoAtlas version" src="https://img.shields.io/github/v/release/wwolanski/monoatlas?color=6256ce&amp;labelColor=343449"></a>
</p>

MonoAtlas is a **framework for designing and maintaining the architecture of JS/TS web application repositories**. It follows a `feature-first layered` architecture with an optional `ports-and-adapters` extension. It supports the `feature-layered` profile for React applications, `module-layered` for Node.js, and `feature-layered`, `layered`, and `flat` for packages.

The project aims to:

- provide tools that make it easier to navigate a codebase
- give AI agents a feedback loop that helps them follow precise architectural rules in agentic workflows
- reduce the cognitive debt that builds up as applications evolve quickly
- provide a web app for designing and learning about architecture

**Core features**

- **Project generation.** `seed` creates starter code, tooling configuration, and a matching architecture contract.
- **Code checks.** `check` builds a dependency graph from imports and re-exports, resolving aliases along the way. It checks the structure and dependencies against the contract and runs enabled quality checks, including type checking, unused code detection, and rules for React and Zustand usage.
- **Code navigation.** `context` shows the owner, detected consumers, and related tests. `inspect` explains the role of a path and the rules that apply to it.
- **Change planning.** `plan` shows how a supported change will affect files, configuration, and rules before you apply it.

<h2 align="center">Rule library</h2>

<p align="center">Browse hundreds of rules for architecture, code quality, and testing.</p>

<p align="center">
  <a href="https://wwolanski.github.io/monoatlas/index.html">
    <img alt="View all rules" src="https://img.shields.io/badge/View%20all%20rules-1f7a4d?style=for-the-badge&amp;logo=github&amp;logoColor=white">
  </a>
</p>

**MonoAtlas builds on the idea behind [@colbymchenry/codegraph](https://github.com/colbymchenry/codegraph) by combining code dependency analysis with an explicit architecture contract.** It checks whether the dependencies it finds between layers and modules follow the declared rules.

<p align="center">
  <a href="./assets/img/monoatlas-structure.png"><img src="./assets/img/monoatlas-structure.png" width="48%" alt="Structure"></a>
  <a href="./assets/img/monoatlas-rules.png"><img src="./assets/img/monoatlas-rules.png" width="48%" alt="Rule library · API-002"></a>
</p>

## Examples

### Example 1 — A forbidden import

> Code in `domain/` imports an adapter from `infrastructure/`.

`matlas check` reports a **`BOUNDARY-002`** violation, points to the import, and suggests extracting a port in the domain or application layer and implementing it in infrastructure.

### Example 2 — Reading the public catalog

> “Where does the server get the data for the public catalog?”

1. **`codegraph_explore "public catalog server"`**

   Uses words from the question to find, among other things, the PostgreSQL adapter and the name `createPostgresStore`.

2. **`matlas context --symbol createPostgresStore`**

   Uses the name found in the previous step. It shows that `createLibraryModule` passes this adapter to `createLibraryService` as a `LibraryStore` and points to related tests.

3. **`matlas check --owner application:api`**

   After you change the composition, this checks the required port bindings (`BOUNDARY-063`), among other things.

CodeGraph lets you trace further uses of the symbol and follow call paths. The two tools complement each other.

### Example 3 — Giving view models their own directory

> In a seeded React project, `orders` keeps `view-model.ts` next to its components. You want future view models for this feature to live under `ui/model/`.

1. **Preview the new layout.**

   ```bash
   matlas options client/src/features/orders \
     --decision ui-model --value directory --format text
   ```

   The preview shows the configuration change from `colocated` to `directory`, the new path for `view-model.ts`, and how the placement rule (`PLACEMENT-002`) would apply.

2. **Update the contract and move the file.** In `.monoatlas/config.yaml`, set `ui-model` to `directory` under `applications.client.architecture.features.orders.decisions`. Then move the file and update its imports.

   ```text
   Before  client/src/features/orders/ui/components/view-model.ts
   After   client/src/features/orders/ui/model/view-model.ts
   ```

3. **Check the new layout.** Run `matlas check --owner application:client`. With the placement rule enabled, the check reports a violation if a view model is still under `ui/components/`.

> [!NOTE]
> Although you can integrate MonoAtlas into an existing project by configuring and restructuring it accordingly, *the tool is designed primarily for building a repository from scratch* and checking subsequent changes against the architecture contract generated by the seed.

---

## Design principles

1. **Coding agents shift the line on what counts as overengineering.** In the pre-AI era, keeping a detailed architecture contract up to date, making structural changes through the CLI, and checking each change against project-specific rules could make routine work too slow, rigid, and generally annoying for many projects. The explicit rules and repeatable commands that took time to follow by hand now give agents a way to make changes, verify them, and keep the contract in sync. Let agents handle that upkeep so you can focus on the architectural decisions.
2. **"Overengineering" as a deliberate trade-off.** Additional layers and files make tracing a single operation more expensive. MonoAtlas's strict rules are often overkill for simple features. Sometimes even a small change can send you back and forth across many files and layers, leading to `context hopping`. We accept that trade-off. *MonoAtlas* does not simplify the code itself. Consistent conventions, predictable paths, and repetition reduce the number of structural decisions you and AI agents have to make with each change to the codebase.
3. **How well you understand a project sets the pace of its development.** Writing code faster is valuable as long as we can explain how the project works, assess the impact of a change, and pick it up again after a break. That is precisely the ability we want to preserve when working on multiple repositories in parallel.
4. **One convention across many repositories.** Projects share the same technology stack, directory roles, key names, conventions, and rules. Knowing one repository makes it easier to find your way around the next and predict where to look for code and where to add new code. One project can serve as a reference for another.

## Architecture

MonoAtlas models the boundaries of applications, packages, and tooling workspaces.
Applications group code into functional modules, and each module organizes its code into layers.
Each module has its own boundary and a public entry point, `index.ts` by default, through which other modules use it.

| Code | Layout |
| --- | --- |
| React client | `feature-layered`. Features in `src/features/` have their own layers, including `ui/`. |
| Node.js server | `module-layered`. Modules in `src/modules/` have their own layers, including `presentation/` for transport. |
| Package | `flat`, `layered`, `feature-layered`, or `auto`. The package generator starts with `flat`. |

### Directory roles and base files

| Directory | Responsibility |
| --- | --- |
| `domain/` | Business rules, models, and values independent of the UI, transport, and persistence. |
| `application/` | Use cases and operation contracts. Depending on the module, this may also include ports, application state, or workflow definitions. |
| `infrastructure/` | Adapter implementations for API calls, persistence, caching, and other external effects. |
| `ui/` | React components, presentation hooks, view models, and interaction state. <sup><img src="./assets/img/client-only.svg" alt="CLIENT ONLY"></sup> |
| `presentation/` | The server module’s transport entry point, including HTTP request handling and response mapping. <sup><img src="./assets/img/server-only.svg" alt="SERVER ONLY"></sup> |
| `composition/` | Connects use cases to adapters and the outer layer. On the client, it can also manage the lifecycle of state instances, subscriptions, and workflow actors. |

- `src/app/` assembles and starts the application.
- On the client, `src/shared/` holds shared code.

In the reference tree, `structural` marks a directory that defines a role, `base` marks a required file (such as a module’s `index.ts`), and `starter` and `example` mark optional starter code and examples.

### Architecture variants

React features form the `architecture.features` map and Node.js modules form the `architecture.modules` map.

#### React client extensions

| Extension | Owner | What it adds and the choices it offers | Seed availability |
| --- | --- | --- | --- |
| `ports-and-adapters` | Feature | Operation contracts in `application/ports/`, implementations in `infrastructure/adapters/`, and wiring in `composition/`. | React seed, off by default |
| `backend-integration` | Feature | Operations in `infrastructure/api/`, either flat or split into `read/` and `write/`. DTOs and mapping alongside operations or in `dto/` and `mappers/`. Shared or module-specific HTTP client. | React seed |
| `server-cache` | Feature | Requires backend integration. The cache lives in `infrastructure/api/cache/`, optionally using TanStack Query. | React seed |
| `client-state` | Feature | Module application state in `application/state/store/`, using Zustand or a custom implementation. | React seed |
| `ui-state` | Feature | State shared across module views in `ui/state/store/`, using React, Zustand, or a custom implementation. | React seed |
| `workflow-state` | Feature | Workflows in `application/state/workflows/`. XState or a custom model, with actor lifecycles in `composition/` and effects behind ports. | React seed |
| `global-state` | Application | Application-wide state in `app/state/store/`, using React, Zustand, or a custom implementation. | React seed |
| `global-styles` | Application | A shared entry point at `shared/ui/styles/globals.css`, with a single file or a split layout. | React seed, on by default |

Local state extensions apply to the selected feature. `global-state` and `global-styles` apply to the application.

The resolver determines where a policy applies. Seed availability indicates which declarations a given profile can generate.

**React client directory and file tree**

```mermaid
---
config:
  flowchart:
    nodeSpacing: 12
    rankSpacing: 23
    padding: 5
---
flowchart LR
    src["src/"]
    src --> app["app/"]
    app --> app_hooks["hooks/"]
    app_hooks --> app_hooks_global_state["global-state/"]
    app --> app_layout["layout/"]
    app --> app_main_ts("main.ts"):::fileNode
    app --> app_providers["providers/"]
    app_providers --> app_providers_dependencies_ts("dependencies.ts"):::fileNode
    app_providers --> app_providers_global_state["global-state/"]
    app --> app_routes["routes/"]
    app_routes --> app_routes_routes_ts("routes.ts"):::fileNode
    app --> app_state["state/"]
    app_state --> app_state_selectors["selectors/"]
    app_state_selectors --> app_state_selectors_selectors_ts("selectors.ts"):::fileNode
    app_state --> app_state_store["store/"]
    app_state_store --> app_state_store_state_ts("state.ts"):::fileNode
    src --> assets["assets/"]
    src --> features["features/"]
    features --> orders["orders/"]
    orders --> orders_application["application/"]
    orders_application --> orders_application_events["events/"]
    orders_application_events --> orders_application_events_events_ts("events.ts"):::fileNode
    orders_application --> orders_application_ports["ports/"]
    orders_application_ports --> orders_application_ports_ports_ts("ports.ts"):::fileNode
    orders_application --> orders_application_read["read/"]
    orders_application_read --> orders_application_read_queries_ts("queries.ts"):::fileNode
    orders_application --> orders_application_state["state/"]
    orders_application_state --> orders_application_state_selectors["selectors/"]
    orders_application_state_selectors --> orders_application_state_selectors_selectors_ts("selectors.ts"):::fileNode
    orders_application_state --> orders_application_state_store["store/"]
    orders_application_state_store --> orders_application_state_store_store_ts("store.ts"):::fileNode
    orders_application_state --> orders_application_state_workflows["workflows/"]
    orders_application_state_workflows --> orders_application_state_workflows_workflow_ts("workflow.ts"):::fileNode
    orders_application --> orders_application_use_cases["use-cases/"]
    orders_application_use_cases --> orders_application_use_cases_use_cases_ts("use-cases.ts"):::fileNode
    orders_application --> orders_application_write["write/"]
    orders_application_write --> orders_application_write_commands_ts("commands.ts"):::fileNode
    orders --> orders_composition["composition/"]
    orders_composition --> orders_composition_cache["cache/"]
    orders_composition_cache --> orders_composition_cache_connect_cache_ts("connect-cache.ts"):::fileNode
    orders_composition --> orders_composition_create_feature_ts("create-feature.ts"):::fileNode
    orders --> orders_domain["domain/"]
    orders_domain --> orders_domain_model_ts("model.ts"):::fileNode
    orders --> orders_index_ts("index.ts"):::fileNode
    orders --> orders_infrastructure["infrastructure/"]
    orders_infrastructure --> orders_infrastructure_adapters["adapters/"]
    orders_infrastructure --> orders_infrastructure_api["api/"]
    orders_infrastructure_api --> orders_infrastructure_api_cache["cache/"]
    orders_infrastructure_api_cache --> orders_infrastructure_api_cache_invalidation["invalidation/"]
    orders_infrastructure_api_cache_invalidation --> orders_infrastructure_api_cache_invalidation_invalidate_ts("invalidate.ts"):::fileNode
    orders_infrastructure_api --> orders_infrastructure_api_dto["dto/"]
    orders_infrastructure_api_dto --> orders_infrastructure_api_dto_transport_types_ts("transport.types.ts"):::fileNode
    orders_infrastructure_api --> orders_infrastructure_api_gateway_ts("gateway.ts"):::fileNode
    orders_infrastructure_api --> orders_infrastructure_api_mappers["mappers/"]
    orders_infrastructure_api_mappers --> orders_infrastructure_api_mappers_mappers_ts("mappers.ts"):::fileNode
    orders_infrastructure_api --> orders_infrastructure_api_read["read/"]
    orders_infrastructure_api_read --> orders_infrastructure_api_read_queries_ts("queries.ts"):::fileNode
    orders_infrastructure_api --> orders_infrastructure_api_write["write/"]
    orders_infrastructure_api_write --> orders_infrastructure_api_write_commands_ts("commands.ts"):::fileNode
    orders_infrastructure --> orders_infrastructure_http["http/"]
    orders_infrastructure_http --> orders_infrastructure_http_client_ts("client.ts"):::fileNode
    orders_infrastructure --> orders_infrastructure_storage["storage/"]
    orders_infrastructure_storage --> orders_infrastructure_storage_storage_ts("storage.ts"):::fileNode
    orders_infrastructure --> orders_infrastructure_workflow_effects["workflow-effects/"]
    orders --> orders_ui["ui/"]
    orders_ui --> orders_ui_components["components/"]
    orders_ui_components --> orders_ui_components_view_model_ts("view-model.ts"):::fileNode
    orders_ui --> orders_ui_hooks["hooks/"]
    orders_ui_hooks --> orders_ui_hooks_application_state["application-state/"]
    orders_ui_hooks --> orders_ui_hooks_ui_state["ui-state/"]
    orders_ui_hooks --> orders_ui_hooks_workflow_state["workflow-state/"]
    orders_ui --> orders_ui_model["model/"]
    orders_ui_model --> orders_ui_model_formatters["formatters/"]
    orders_ui_model_formatters --> orders_ui_model_formatters_formatters_ts("formatters.ts"):::fileNode
    orders_ui_model --> orders_ui_model_mappers["mappers/"]
    orders_ui_model_mappers --> orders_ui_model_mappers_mappers_ts("mappers.ts"):::fileNode
    orders_ui_model --> orders_ui_model_view_model_ts("view-model.ts"):::fileNode
    orders_ui --> orders_ui_providers["providers/"]
    orders_ui_providers --> orders_ui_providers_application_state["application-state/"]
    orders_ui_providers --> orders_ui_providers_ui_state["ui-state/"]
    orders_ui_providers --> orders_ui_providers_workflow_state["workflow-state/"]
    orders_ui --> orders_ui_state["state/"]
    orders_ui_state --> orders_ui_state_actions["actions/"]
    orders_ui_state_actions --> orders_ui_state_actions_actions_ts("actions.ts"):::fileNode
    orders_ui_state --> orders_ui_state_selectors["selectors/"]
    orders_ui_state_selectors --> orders_ui_state_selectors_selectors_ts("selectors.ts"):::fileNode
    orders_ui_state --> orders_ui_state_store["store/"]
    orders_ui_state_store --> orders_ui_state_store_state_ts("state.ts"):::fileNode
    src --> shared["shared/"]
    shared --> shared_domain["domain/"]
    shared_domain --> shared_domain_domain_ts("domain.ts"):::fileNode
    shared --> shared_http["http/"]
    shared_http --> shared_http_client_ts("client.ts"):::fileNode
    shared --> shared_lib["lib/"]
    shared --> shared_ui["ui/"]
    shared_ui --> shared_ui_components["components/"]
    shared_ui --> shared_ui_hooks["hooks/"]
    shared_ui --> shared_ui_styles["styles/"]
    shared_ui_styles --> shared_ui_styles_globals_css("globals.css"):::fileNode
    shared_ui_styles --> shared_ui_styles_reset_css("reset.css"):::fileNode
    shared_ui_styles --> shared_ui_styles_tokens_css("tokens.css"):::fileNode

    classDef fileNode fill:#80808018,stroke-dasharray:4 3,stroke-width:1px,font-family:monospace,font-size:13px
    classDef appRole fill:#14532d,stroke:#166534,color:#f0fdf4,stroke-width:2px
    classDef sharedRole fill:#ede9fe,stroke:#7c3aed,color:#4c1d95,stroke-width:2px
    classDef applicationRole fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:2px
    classDef domainRole fill:#ffe4e6,stroke:#be123c,color:#881337,stroke-width:2px
    classDef infrastructureRole fill:#fef9c3,stroke:#a16207,color:#713f12,stroke-width:2px
    classDef uiRole fill:#dbeafe,stroke:#2563eb,color:#1e3a8a,stroke-width:2px
    classDef libRole fill:#ffedd5,stroke:#c2410c,color:#7c2d12,stroke-width:2px

    class app appRole
    class shared sharedRole
    class orders_application applicationRole
    class orders_domain,shared_domain domainRole
    class orders_infrastructure infrastructureRole
    class orders_ui,shared_ui uiRole
    class shared_lib libRole
```

#### Node.js server extensions

You can enable HTTP, scheduled jobs, and workers independently for each application.

| ID | Owner | Path in `architecture` | What it adds and the choices it offers | Seed availability |
| --- | --- | --- | --- | --- |
| `http` | Server application | `extensions.http` | The `fastify` engine. In `decisions`, you declare `cors`, `rate-limit`, `helmet`, `multipart`, `jwt`, `openapi-import`, `openapi-export`, and `openapi-publication`. The rate limiter takes `max` and `timeWindowMs`. | `node-server` seed, Notes, and Inventory reservation |
| `logging` | Server application | `extensions.logging` | Request logging with redaction at Pino paths such as `req.headers.authorization`. | `node-server` seed and Notes API |
| `schedule` | Server application | `extensions.schedule` | Handlers that run at a fixed interval or at a specific time in a chosen time zone. | `node-server` seed |
| `workers` | Server application | `extensions.workers` | Queues, consumers, handlers, and an in-memory or custom adapter. | `node-server` seed |
| `ports-and-adapters` | Business module | `modules.<id>.extensions.ports-and-adapters` | Ports in `application/ports/` and implementations in `infrastructure/adapters/`. | `node-server` seed |
| `storage` | Business module | `modules.<id>.decisions.storage` | Choice of storage adapter, either `memory` or `postgres`. | Notes supports both adapters. Inventory reservation uses `memory`. |

Client transport is a React application decision in `applications.<id>.architecture.decisions.transport`. It specifies the API server ID and either `proxy` or `cors` mode.

**Node.js server directory and file tree with the `directional` layout**

```mermaid
---
config:
  flowchart:
    nodeSpacing: 12
    rankSpacing: 23
    padding: 5
---
flowchart LR
    src["src/"]
    src --> app["app/"]
    app --> app_assembly["assembly/"]
    app_assembly --> app_assembly_build_app_ts("build-app.ts"):::fileNode
    app_assembly --> app_assembly_index_ts("index.ts"):::fileNode
    app_assembly --> app_assembly_schedule_jobs_ts("schedule-jobs.ts"):::fileNode
    app_assembly --> app_assembly_start_workers_ts("start-workers.ts"):::fileNode
    app --> app_bootstrap["bootstrap/"]
    app_bootstrap --> app_bootstrap_main_ts("main.ts"):::fileNode
    app --> app_infrastructure["infrastructure/"]
    app_infrastructure --> app_infrastructure_in_memory_scheduler_ts("in-memory-scheduler.ts"):::fileNode
    app_infrastructure --> app_infrastructure_in_memory_worker_runtime_ts("in-memory-worker-runtime.ts"):::fileNode
    app --> app_plugins["plugins/"]
    app_plugins --> app_plugins_health_ts("health.ts"):::fileNode
    src --> modules["modules/"]
    modules --> orders["orders/"]
    orders --> orders_application["application/"]
    orders_application --> orders_application_ports["ports/"]
    orders_application_ports --> orders_application_ports_in["in/"]
    orders_application_ports --> orders_application_ports_out["out/"]
    orders_application --> orders_application_runtime_handlers_ts("runtime-handlers.ts"):::fileNode
    orders --> orders_composition["composition/"]
    orders_composition --> orders_composition_fastify_plugin_ts("fastify-plugin.ts"):::fileNode
    orders --> orders_domain["domain/"]
    orders --> orders_index_ts("index.ts"):::fileNode
    orders --> orders_infrastructure["infrastructure/"]
    orders_infrastructure --> orders_infrastructure_adapters["adapters/"]
    orders_infrastructure_adapters --> orders_infrastructure_adapters_in["in/"]
    orders_infrastructure_adapters --> orders_infrastructure_adapters_out["out/"]
    orders --> orders_presentation["presentation/"]
    orders_presentation --> orders_presentation_http["http/"]
    orders --> orders_register_http_ts("register-http.ts"):::fileNode
    src --> scripts["scripts/"]
    scripts --> scripts_export_openapi_ts("export-openapi.ts"):::fileNode
    src --> shared["shared/"]
    shared --> shared_server_runtime_types_ts("server-runtime.types.ts"):::fileNode

    classDef fileNode fill:#80808018,stroke-dasharray:4 3,stroke-width:1px,font-family:monospace,font-size:13px
    classDef appRole fill:#14532d,stroke:#166534,color:#f0fdf4,stroke-width:2px
    classDef sharedRole fill:#ede9fe,stroke:#7c3aed,color:#4c1d95,stroke-width:2px
    classDef applicationRole fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:2px
    classDef domainRole fill:#ffe4e6,stroke:#be123c,color:#881337,stroke-width:2px
    classDef infrastructureRole fill:#fef9c3,stroke:#a16207,color:#713f12,stroke-width:2px
    classDef uiRole fill:#dbeafe,stroke:#2563eb,color:#1e3a8a,stroke-width:2px

    class app appRole
    class shared sharedRole
    class orders_application applicationRole
    class orders_domain domainRole
    class app_infrastructure,orders_infrastructure infrastructureRole
    class orders_presentation uiRole
```

## Built-in integrations

| Area | Tools and scope |
| --- | --- |
| Client | React and React DOM in the Vite seed. MonoAtlas checks how you organize components and hooks and where you place CSS and CSS Modules, among other things. |
| Data and state | TanStack Query (`@tanstack/react-query`, `@tanstack/query-core`), Zustand, and XState (`xstate`, `@xstate/react`). MonoAtlas generates code for the selected variants and checks usage patterns it recognizes. |
| Server | Node.js and Fastify. The `node-server` seed with HTTP supports explicit route registration or `@fastify/autoload`, types derived from JSON schemas using `@fastify/type-provider-json-schema-to-ts`, and development runs with `tsx`. |
| Fastify plugins | You declare CORS, rate limiting, Helmet, multipart, and JWT decisions in `applications.<id>.architecture.extensions.http.decisions`. The checker evaluates recognized registrations and values against public HTTP rules. `tests run` provides behavioral evidence, such as a preflight request or a rate limit reset. |
| OpenAPI | Fastify route analysis can use a local OpenAPI 3.0 or 3.1 specification (YAML or JSON) and an explicit mapping of operations to source files. Import, export, and publication are separate declarations. |
| Storage | The `storage` decision belongs to a module in `applications.<id>.architecture.modules`. The `full-system` seed includes a PostgreSQL setup task. |
| Testing | Vitest and V8 coverage, Testing Library with jsdom, Playwright, and the built-in `node:test` runner. You can connect other runners through the `monoatlas.test-bridge/v1` protocol. |
| Static analysis | TypeScript for type checking, ESLint and Oxlint for linting, and Knip for detecting unused code and dependencies. MonoAtlas uses rules for React, Hooks, Fast Refresh, `typescript-eslint`, Vitest, and TanStack Query, along with plugins such as `eslint-plugin-boundaries`, `eslint-plugin-import-x`, and `eslint-plugin-granular-selectors`. |
| Workspaces and changes | Analysis of npm and pnpm workspaces with `node_modules`, and selection of the analysis scope based on Git changes. |

When you enable `openapi-export` in `applications.<id>.architecture.extensions.http.decisions`, the API build writes the artifact to the declared path.
The `node-server` seed suggests `dist/openapi.json`. The `full-system` seed also uses a path relative to the API workspace.

## Explore

| Command | Result |
| --- | --- |
| `matlas context <path>` or `matlas context --symbol <name>` | Code owner, public entry points, detected consumers, and related tests. |
| `matlas inspect <path>` | Architectural role, boundary, and rules that apply to the path. |
| `matlas options <path>` | Current and available architecture options, with reasons why some are unavailable. |
| `matlas reference` | The tree that follows from the chosen architecture. |
| `matlas decisions` | Catalog of decisions and extensions. |

See [Example 3](#example-3--giving-view-models-their-own-directory) for a decision preview and the migration that follows it.

`matlas config --proposal` checks the repository configuration.
`matlas plan` shows the plan for a supported change, such as adding a feature or a package.
`matlas check` analyzes the entire repository. `matlas check --since HEAD` limits the analysis to the scope affected by Git changes.

## CLI

```text
$ matlas --help
MonoAtlas — repository structure, architecture and code quality

Usage:
  matlas check [options]  Run enabled architecture, structure and code quality checks.
  matlas <command> [arguments] [options]

More commands:
  matlas help verify   Checks, tests and reports.
  matlas help explore  Code ownership and architecture (context, inspect, options).
  matlas help policy   Rule catalog and requirements (rules, inspect-rule).
  matlas help change   Architecture change planning and application.
  matlas help setup    Repository configuration and project generation.

Command help: matlas <command> --help
Output options: matlas help output
```

## Web

> [!WARNING]
> **The web app is experimental.**

In **Structure**, you configure workspaces and architecture, check which imports are allowed, and browse seed files.

You can export the project to the CLI or generate it locally through **Operations**. In **Rule library**, you can look up requirements, see where rules apply, and find out how to fix violations.

Start the web app from the repository root with

```bash
npm ci
npm run dev
```