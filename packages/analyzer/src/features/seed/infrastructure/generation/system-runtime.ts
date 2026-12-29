import { serverRuntimeCatalog } from "#src/features/architecture/catalogs.js";
import { fastifySeedRoutes } from "#src/features/architecture/contracts.js";
import type { RepositoryModelConfig, RepositoryPackage, RepositorySystemConfig, ExplicitArchitecture, ServerArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/index.js";
import {
  generatedBrowserPackageContracts, generatedServerPackageContracts, materializeRepositoryConfig,
  materializeRepositoryTooling, projectRepositoryTooling,
} from "#src/features/architecture/index.js";
import {
  CODEGRAPH_GITIGNORE_LINES, CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER,
  seedContentFingerprint,
} from "#src/features/architecture/primitives.js";
import type { SystemDesign } from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderGeneratedTestingGuide } from "#src/features/seed/domain/generation/testing-guide.js";
import { generatedTestSuite, generatedTestingSystem } from "#src/features/seed/domain/generation/testing-system-seed.js";
import { authoredRepositoryConfigJson } from "#src/features/seed/infrastructure/generation/authored-repository-config.js";
import { backgroundProcessFiles, backgroundProcessScripts } from "#src/features/seed/infrastructure/generation/server-runtime-process.js";
import { createSystemClientRuntime } from "#src/features/seed/infrastructure/generation/system-client-runtime.js";
import { developmentSource } from "#src/features/seed/infrastructure/generation/system-development.js";
import { createSystemPackageRuntime, systemContractSource, systemSchemas } from "#src/features/seed/infrastructure/generation/system-package-runtime.js";
import { createSystemServerRuntime } from "#src/features/seed/infrastructure/generation/system-server-runtime.js";
import { notesHttpBehaviorRequirements, notesStorageBehaviorRequirement } from "#src/features/seed/infrastructure/generation/system-server-test-source.js";

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const file = (path: string, content: string) => ({ kind: "file", path, content });
const schemaPath = "packages/contracts/src/v1.ts";

function systemDeclaration(design: SystemDesign): RepositorySystemConfig {
  const httpOptions = design.applications.api.architecture.fastify.options;
  const postgres = Object.values(design.modules).some(({ storage }) => storage === "postgres");
  const route = "apps/api/src/modules/notes/presentation/http/notes-routes.ts";
  return {
    version: 1,
    contracts: { "notes-v1": { owner: "contracts", publicEntry: "./v1", version: "1.0.0", schemas: Object.fromEntries(Object.keys(systemSchemas)
      .map((name) => [name, { export: name, source: schemaPath }])) } },
    operations: {
      "list-notes": { owner: "api", method: "GET", path: "/api/v1/notes", source: route, routeExport: "registerNotesRoutes",
        contract: { id: "notes-v1", schemas: { response: "notesResponseSchema" }, responseStatuses: [200] } },
      "create-note": { owner: "api", method: "POST", path: "/api/v1/notes", source: route, routeExport: "registerNotesRoutes",
        contract: { id: "notes-v1", schemas: { body: "createNoteBodySchema", response: "noteResponseSchema" }, responseStatuses: [200, 201] } },
    },
    consumers: { client: { owner: "client", contract: "notes-v1", publicEntry: "./v1", version: "1.0.0" } },
    artifacts: { "contract-document": { owner: { kind: "package", id: "contracts" }, path: "packages/contracts/generated/contract-document.json",
      sources: [schemaPath], sourceFingerprint: `sha256:${seedContentFingerprint(JSON.stringify([{ path: schemaPath, content: systemContractSource }]))}` } },
    environment: { keys: {
      VITE_API_URL: { classification: "public", browserExports: ["client"], browserUses: ["client"] },
      ...(postgres ? { DATABASE_URL: { classification: "secret", browserExports: [], browserUses: [] } } : {}),
      ...(httpOptions.cors && "env" in httpOptions.cors.origin && httpOptions.cors.origin.env ? { [httpOptions.cors.origin.env]: { classification: "public", browserExports: [], browserUses: [] } } : {}),
      ...(httpOptions.jwt ? { [httpOptions.jwt.secretEnv]: { classification: "secret", browserExports: [], browserUses: [] } } : {}),
    } },
    authentication: { applications: { api: { active: Boolean(httpOptions.jwt) } }, routes: {
      "list-notes": { access: httpOptions.jwt ? "authenticated" : "public" },
      "create-note": { access: httpOptions.jwt ? "authenticated" : "public" },
    } },
  };
}

function packagePolicy(sourceEntrypoints: readonly string[], allowedDependencies: readonly string[]) {
  return materializeRepositoryTooling({ packagePolicy: { packages: { "@example/seed": {
    layout: "flat", sourceEntrypoints, allowedDependencies,
  } } } }).packagePolicy.packages["@example/seed"] as RepositoryPackage["policy"];
}

function repositoryConfig(
  design: SystemDesign, serverArchitecture: ServerArchitectureConfig,
  clientArchitecture: ExplicitArchitecture | undefined, serverDependencies: Record<string,string>,
  fastifyModules: Record<string,string> | undefined,
) {
  const packageProjects = [
    "packages/contracts/tsconfig.json", "packages/contracts/tsconfig.tests.json",
    "packages/core/tsconfig.json", "packages/core/tsconfig.tests.json",
  ];
  const typecheckProjects = [...packageProjects, "apps/api/tsconfig.json", "apps/client/tsconfig.json", "tsconfig.tools.json"];
  const defaultClientArchitecture = { extensions: { "backend-integration": true, "global-styles": false, "ports-and-adapters": false },
    decisions: { "http-client": "feature" }, features: { notes: { extensions: { "ports-and-adapters": false } } } };
  const materialized = materializeRepositoryTooling({
    architecture: clientArchitecture ?? defaultClientArchitecture,
    applications: { client: { kind: "react-client", root: "apps/client", testing: null } },
    paths: { packages: "packages", tsconfig: "apps/client/tsconfig.json" }, alias: "#src",
    typescript: { lintProject: "apps/client/tsconfig.json", projects: typecheckProjects.filter((project) => !project.endsWith("/tsconfig.tests.json")),
      manifest: ["apps/client/src/**/*.ts", "apps/client/src/**/*.tsx", "apps/client/tests/**/*.ts", "apps/client/vite.config.ts", "apps/api/src/**/*.ts", "apps/api/tests/**/*.ts", "apps/api/scripts/**/*.ts",
        "packages/*/src/**/*.ts", "packages/*/tests/**/*.ts", "scripts/**/*.ts"] },
    ignores: ["**/node_modules/**", "**/dist/**", "**/generated/**", "**/coverage/**"],
    tools: { eslint: { enabled: false }, typecheck: { enabled: true, projects: typecheckProjects },
    knip: { enabled: true, config: ".monoatlas/knip.json", project: "auto" } },
  }, { featureNames: Object.keys(clientArchitecture?.features ?? defaultClientArchitecture.features) });
  const response = (status: number) => ({ status, contentType: "application/json" });
  const route = (method: "GET" | "POST", body: boolean, success: number) => ({ file: "src/modules/notes/presentation/http/notes-routes.ts", kind: "business" as const,
    method, url: "/api/v1/notes", body, query: false, success: [response(success)], errors: [response(400), response(500)] });
  const architecture = { ...serverArchitecture, ...(design.applications.api.architecture.logging ? { logging: design.applications.api.architecture.logging } : {}),
    fastify: { version: 1 as const, registration: "explicit" as const, options: structuredClone(design.applications.api.architecture.fastify.options),
    entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
    modules: fastifyModules ?? Object.fromEntries(Object.keys(serverArchitecture.modules).map((id) => [id, `src/modules/${id}/register-http.ts`])), autoloadEntries: [],
    routes: fastifySeedRoutes([{ file: "src/app/plugins/health.ts", kind: "technical" as const, method: "GET" as const, url: "/health", body: false, query: false,
      success: [response(200)], errors: [] },
    { file: "src/app/plugins/health.ts", kind: "technical" as const, method: "GET" as const, url: "/ready", body: false, query: false,
      success: [response(200)], errors: [response(503)] }, route("GET", false, 200), route("POST", true, 201),
    ...(design.applications.api.architecture.fastify.options.openapiPublication ? [{ file: "src/app/assembly/build-app.ts", kind: "technical" as const, method: "GET" as const, url: design.applications.api.architecture.fastify.options.openapiPublication.route,
      body: false, query: false, success: [], errors: [] }] : [])], design.exposeHeadRoutes) } };
  const config = materializeRepositoryConfig({
    workspaces: Object.fromEntries([["client", "apps/client"], ["api", "apps/api"], ["contracts", "packages/contracts"], ["core", "packages/core"]]
      .map(([id, root]) => [id, { root, manifest: `${root}/package.json` }])),
    applications: {
      client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: ["notes"],
        architecture: materialized.architecture, testing: null, scaffolding: null, rules: {}, transport: structuredClone(design.applications.client.transport) },
      api: { workspaceId: "api", profile: { id: "node-server", version: 1 }, units: Object.keys(serverArchitecture.modules), architecture,
        testing: { runner: "node-test", environment: "node", files: ["tests/**/*.test.ts"] }, scaffolding: null, rules: {} },
    },
    packages: {
      contracts: { workspaceId: "contracts", name: "@example/contracts", capabilities: ["browser", "node"],
        policy: packagePolicy(["src/v1.ts"], ["json-schema-to-ts"]),
        contract: { kind: "contracts", distribution: "publishable", entries: { "./v1": { source: "src/v1.ts", capabilities: ["browser", "node"], kind: "runtime" } } } },
      core: { workspaceId: "core", name: "@example/core", capabilities: ["browser", "node"], policy: packagePolicy(["src/index.ts"], []),
        contract: { kind: "pure", distribution: "publishable", entries: { ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "runtime" } } } },
    },
    unmanaged: {}, tooling: { ...projectRepositoryTooling(materialized),
      paths: { source: "apps/client/src", features: "apps/client/src/features", tests: "apps/client/tests", packages: "packages", tsconfig: "apps/client/tsconfig.json" } },
    externalPackages: { ...generatedBrowserPackageContracts(materialized.architecture), ...generatedServerPackageContracts(serverDependencies) },
    system: systemDeclaration(design),
  });
  const buildPackages = [{ argv: ["npm", "run", "build:packages"], cwd: ".", timeoutMs: 120_000 }];
  const suites = [
    generatedTestSuite({ id: "api-integration", owner: "application:api", kind: "integration", runner: "node-test",
      runnerVersion: serverRuntimeCatalog.node.reference, cwd: "apps/api", files: ["tests/src/modules/notes/notes-api.integration.test.ts"],
      environment: "node", prerequisites: buildPackages }),
    ...(design.modules.notes.storage === "postgres" ? [generatedTestSuite({ id: "api-postgres-integration", owner: "application:api",
      kind: "integration", runner: "node-test", runnerVersion: serverRuntimeCatalog.node.reference, cwd: "apps/api",
      files: ["tests/src/modules/notes/postgres-repository.integration.test.ts"], environment: "node", prerequisites: buildPackages,
      environmentVariables: { DATABASE_URL: { classification: "secret", required: true } } })] : []),
    generatedTestSuite({ id: "client-unit", owner: "application:client", kind: "unit", runner: "node-test",
      runnerVersion: serverRuntimeCatalog.node.reference, cwd: "apps/client", files: ["tests/src/**/*.unit.test.ts"], environment: "node" }),
    generatedTestSuite({ id: "contracts-unit", owner: "package:contracts", kind: "unit", runner: "node-test",
      runnerVersion: serverRuntimeCatalog.node.reference, cwd: "packages/contracts", files: ["tests/src/**/*.unit.test.ts"], environment: "node",
      prerequisites: buildPackages }),
    generatedTestSuite({ id: "core-unit", owner: "package:core", kind: "unit", runner: "node-test",
      runnerVersion: serverRuntimeCatalog.node.reference, cwd: "packages/core", files: ["tests/src/**/*.unit.test.ts"], environment: "node",
      prerequisites: buildPackages }),
  ];
  Object.assign(config, { testingSystem: generatedTestingSystem(config, suites, {}, [
    ...notesHttpBehaviorRequirements(architecture.fastify.options),
    notesStorageBehaviorRequirement(design.modules.notes.storage!),
  ]) });
  return config;
}

function generatorSource() {
  return `import fs from "node:fs";
import { createHash } from "node:crypto";
import { createNoteBodySchema, noteResponseSchema, notesResponseSchema, errorSchema } from "@example/contracts/v1";
const sourcePath = "packages/contracts/src/v1.ts";
const sourceFingerprint = "sha256:" + createHash("sha256").update(JSON.stringify([{ path: sourcePath, content: fs.readFileSync(sourcePath, "utf8") }])).digest("hex");
fs.mkdirSync("packages/contracts/generated", { recursive: true });
fs.writeFileSync("packages/contracts/generated/contract-document.json", JSON.stringify({ sourceFingerprint, version: "1.0.0",
  schemas: { createNoteBodySchema, noteResponseSchema, notesResponseSchema, errorSchema } }, null, 2) + "\\n");
// Review and update the declaration fingerprint explicitly together with source changes.
console.log("Generated contract-document.json; expected system.artifacts.contract-document.sourceFingerprint=" + sourceFingerprint);
`;
}

export function createSystemRuntime(
  design: SystemDesign, serverArchitecture: ServerArchitectureConfig,
  clientArchitecture: ExplicitArchitecture | undefined = undefined,
  { fastifyModules, schedule, workers }: { fastifyModules?: Record<string, string>; schedule?: ServerScheduleConfig; workers?: ServerWorkersConfig } = {},
): { entries: { kind: string; path: string; content: string; }[]; config: RepositoryModelConfig & Record<string, unknown>; } {
  const httpOptions = design.applications.api.architecture.fastify.options;
  const postgres = design.modules.notes.storage === "postgres";
  const exportOpenApi = Boolean(httpOptions.openapiExport);
  const architecture = { ...serverArchitecture, ...(schedule ? { schedule } : {}), ...(workers ? { workers } : {}) };
  if (fastifyModules && !Object.hasOwn(fastifyModules, "notes")) {
    throw new TypeError("The Notes system seed requires the notes module to register its declared HTTP routes.");
  }
  const backend = createSystemServerRuntime(design, architecture, fastifyModules);
  const config = repositoryConfig(design, architecture, clientArchitecture, backend.dependencies, fastifyModules);
  const separateProcesses = backgroundProcessFiles(architecture).filter((file) => file !== "src/app/bootstrap/main.ts");
  const apiTs = { compilerOptions: { target: "ES2022", lib: ["ES2023"], module: "NodeNext", moduleResolution: "NodeNext",
    types: ["node"], rootDir: ".", outDir: "dist", noEmit: true, strict: true, exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true, verbatimModuleSyntax: true, skipLibCheck: true, esModuleInterop: true,
    allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true },
    include: ["src/**/*.ts", "tests/**/*.ts", "scripts/**/*.ts"], exclude: ["dist", "node_modules"] };
  const entries = [...createSystemPackageRuntime(), ...createSystemClientRuntime(design, config.applications.client.architecture as ExplicitArchitecture), ...backend.entries,
    file("package.json", json({ name: "example-system", version: "1.0.0", private: true, type: "module", engines: { node: serverRuntimeCatalog.node.engines },
      workspaces: ["packages/*", "apps/*"], scripts: {
        "build:packages": "npm run build --workspace @example/contracts && npm run build --workspace @example/core",
        build: "npm run build:packages && npm run build --workspace @example/api && npm run build --workspace @example/client",
        ...(exportOpenApi ? { "openapi:export": "npm run build:packages && npm run build --workspace @example/api" } : {}),
        test: "npm run build:packages && npm test --workspaces --if-present",
        "tests:run": "matlas tests run --gate generated-primary",
        "tests:verify": "matlas tests verify --gate generated-primary",
        verify: "npm run check && npm run tests:run && npm run tests:verify && npm run test && npm run build",
        typecheck: "npm run build:packages && npm run typecheck --workspace @example/contracts && npm run typecheck --workspace @example/core && npm run typecheck --workspace @example/api && npm run typecheck --workspace @example/client && tsc --noEmit -p tsconfig.tools.json",
        dev: "node scripts/dev.mjs", start: "npm start --workspace @example/api", generate: "npm run build --workspace @example/contracts && node --import tsx scripts/generate.ts",
        check: "matlas check", "check:contracts": "matlas repo" },
      devDependencies: { "@example/contracts": "1.0.0", "@monoatlas/cli": "0.0.0-local", "@types/node": serverRuntimeCatalog.devDependencies["@types/node"], knip: serverRuntimeCatalog.rootDevDependencies.knip, tsx: serverRuntimeCatalog.devDependencies.tsx,
        [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER } })),
    file(".github/workflows/verify.yml", [
      "name: verify", "", "on: [push, pull_request]", "", "permissions:", "  contents: read", "",
      "jobs:", "  verify:", "    runs-on: ubuntu-latest", "    env:",
      "      MONOATLAS_TEST_WORKERS: 1", "      MONOATLAS_CI_TEST_WORKERS: 1", "    steps:",
      "      - uses: actions/checkout@v4", "      - uses: actions/setup-node@v4", "        with:",
      `          node-version: ${serverRuntimeCatalog.node.reference}`, "          cache: npm", "      - run: npm ci",
      "      - run: npm run check", "      - run: npm run tests:run", "      - run: npm run tests:verify", "      - run: npm run build", "",
    ].join("\n")),
    file("apps/api/package.json", json({ name: "@example/api", version: "1.0.0", private: true, type: "module",
      exports: { ".": "./dist/src/app/assembly/build-app.js" }, engines: { node: serverRuntimeCatalog.node.engines }, scripts: {
        build: "tsc -p tsconfig.build.json", start: "node --env-file-if-exists=.env dist/src/app/bootstrap/main.js",
        dev: "node --env-file-if-exists=.env --import tsx --watch src/app/bootstrap/main.ts",
        ...backgroundProcessScripts(architecture, "src/app/bootstrap/main.ts"),
        test: "npm run build && node --test tests/src/modules/notes/notes-api.integration.test.ts",
        ...(exportOpenApi ? { postbuild: "npm run openapi:export", "openapi:export": "node dist/src/scripts/export-openapi.js" } : {}),
        ...(postgres ? { "test:postgres": "npm run build && node --test tests/src/modules/notes/postgres-repository.integration.test.ts",
          migrate: "node --env-file-if-exists=.env --import tsx scripts/migrate.ts" } : {}), typecheck: "tsc --noEmit -p tsconfig.json" },
      dependencies: backend.dependencies, devDependencies: backend.devDependencies })),
    file("apps/api/tsconfig.json", json(apiTs)),
    file("tsconfig.tools.json", json({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true,
      types: ["node"], skipLibCheck: true }, include: ["scripts/**/*.ts"] })),
    file("apps/api/tsconfig.build.json", json({ extends: "./tsconfig.json", compilerOptions: { noEmit: false, sourceMap: true },
      include: ["src/**/*.ts"], exclude: ["scripts", "tests", "dist", "node_modules"] })),
    file(".monoatlas/config.yaml", authoredRepositoryConfigJson(config)),
    file(".monoatlas/AGENTS.md", renderGeneratedTestingGuide(config.testingSystem)),
    file(".monoatlas/knip.json", json({ workspaces: {
      ".": { entry: ["scripts/dev.mjs", "scripts/generate.ts"], project: ["scripts/**/*.{mjs,ts}"] },
      "apps/api": { entry: ["src/app/bootstrap/main.ts", ...separateProcesses, ...Object.values((config.applications.api.architecture as ServerArchitectureConfig).fastify!.modules), "tests/src/modules/notes/notes-api.integration.test.ts",
        ...(exportOpenApi ? ["src/scripts/export-openapi.ts"] : []),
        ...(postgres ? ["tests/src/modules/notes/postgres-repository.integration.test.ts", "scripts/migrate.ts"] : [])],
        project: ["src/**/*.ts", "tests/**/*.ts", ...(postgres ? ["scripts/**/*.ts"] : [])] },
      "apps/client": { entry: ["src/app/main.tsx", "tests/src/**/*.unit.test.ts"], project: ["src/**/*.{ts,tsx}", "tests/src/**/*.unit.test.ts"] },
      "packages/contracts": { entry: ["src/v1.ts", "tests/src/**/*.unit.test.ts"], project: ["src/**/*.ts", "tests/src/**/*.unit.test.ts"] },
      "packages/core": { entry: ["src/index.ts", "tests/src/**/*.unit.test.ts"], project: ["src/**/*.ts", "tests/src/**/*.unit.test.ts"] },
    } })),
    file("packages/contracts/generated/contract-document.json", json({
      sourceFingerprint: config.system!.artifacts["contract-document"].sourceFingerprint, version: "1.0.0", schemas: systemSchemas })),
    file("scripts/dev.mjs", developmentSource({ packages: ["packages/contracts", "packages/core"], server: "apps/api", client: "apps/client" })), file("scripts/generate.ts", generatorSource()),
    file(".node-version", `${serverRuntimeCatalog.node.reference}\n`),
    file(".gitignore", `node_modules/\n**/dist/\n**/*.tsbuildinfo\n.env\n**/.env\n${httpOptions.openapiExport?.artifact === "openapi.json" ? "/apps/api/openapi.json\n" : ""}\n${CODEGRAPH_GITIGNORE_LINES.join("\n")}\n`),
    file("README.md", `# Notes system\n\nNode ${serverRuntimeCatalog.node.reference}. Run npm install, npm run build, npm test and npm run dev.\n\`matlas check\` runs the enabled repository checks. Other commands are listed in the [CLI reference](.monoatlas/AGENTS.md).\nClient: http://127.0.0.1:5173. API: http://127.0.0.1:3000; GET /health reports liveness; GET /ready checks dependency/schema readiness.\nDev watches built public workspace exports. npm start runs the emitted API. Stop dev with SIGINT/SIGTERM.\n${exportOpenApi ? `\nThe API build generates \`apps/api/${httpOptions.openapiExport!.artifact}\`. Run \`npm run openapi:export\` to build and export just the API.\n` : ""}\nTransport: ${design.applications.client.transport.mode}. CORS origin and credentials are configured by the API HTTP declaration.\n${httpOptions.jwt ? `Auth uses a JWT with tenant and subject claims; configure ${httpOptions.jwt.secretEnv} in the API process and enter a token in the client.\n` : ""}Do not put secrets in VITE_ variables.\n\nPersistence: ${design.modules.notes.storage}. PostgreSQL requires DATABASE_URL and the explicit npm run migrate --workspace @example/api deployment task.\nStart/check never migrate; readiness fails for an incompatible schema. npm run test:postgres --workspace @example/api requires a dedicated migrated test database.\nMemory state is local to each application instance. Request context, timeout, idempotency and retry limits are documented in docs/server-behavior.md.\n\nEdit packages/contracts/src/v1.ts for API v1; types, runtime validation and serialization share this schema.\nRun npm run generate explicitly and review the system artifact fingerprint printed by the generator. Check only verifies drift.\nA breaking v1 change requires consumer migration or a new explicit public subpath/endpoint; no implicit version fallback.\n`),
    file("docs/server-behavior.md", `# Server behavior contract\n\nEach request owns its tenant, subject, request ID and abort signal. The reference uses bearer JWT when auth is enabled; cookies and credentials are off.\nPOST idempotency is scoped to tenant and request key. A transaction stores the note and key atomically; conflicting reuse must not produce a second effect.\nThe PostgreSQL pool owns at most 10 clients: connection acquisition is bounded to 1500 ms, statement execution to 5000 ms, the driver query wait to 6000 ms, and lock waits to 1000 ms. There is no automatic retry. A caller may retry a failed write with the same tenant, key and payload; changing the payload for that key returns 409. Callers receive a stable sanitized error DTO. Client disconnect aborts in-flight work through the request signal; the adapter rolls back an uncommitted transaction and releases or destroys its owned connection. For active PostgreSQL queries the adapter attempts an explicit CancelRequest before destroying the connection. Each lease may open one temporary cancel channel and remains held through the cancel-channel wait and first query-settlement wait (1500 ms each). After destroying the connection, the final callback-settlement wait is bounded to 1500 ms; all three cleanup waits total at most 4500 ms. If cancel transport fails, connection destruction and the statement/query timeouts provide the bounded fallback. Memory checks the same abort signal before committing. Cancellation after a commit cannot undo that commit.\nWithout auth the explicit x-tenant-id header selects a tenant (default public); with auth only the signed tenantId claim is authoritative, and a subject claim is required. Request ID and abort signal remain request-local. Log redaction and response sanitization are separate tests; redaction covers the declared structured fields and is not a promise to sanitize arbitrary free-form strings.\nReadiness checks the declared database schema version. Migration is a separate deployment step; application startup, analyzer check and architecture apply do not invoke it.\nThe optional OpenAPI document route is declared technical; its runtime-generated document is checked by integration tests. The optional multipart example has explicit size limits and is not a general streaming/queue/WebSocket integration. Unrecognized wrappers require their own behavior tests.\n`),
  ];
  return { entries, config };
}
