import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/domain/architecture/consumer-typescript.js";
import { fastifySeedRoutes } from "#src/domain/architecture/fastify-config.js";
import { generatedBrowserPackageContracts, generatedServerPackageContracts } from "#src/domain/architecture/generated-external-packages.js";
import { materializeRepositoryConfig, materializeRepositoryTooling, projectRepositoryTooling } from "#src/domain/architecture/repository-configuration.js";
import { seedContentFingerprint } from "#src/domain/architecture/seed-fingerprint.js";
import runtimeCatalog from "#src/domain/architecture/server-runtime-catalog.json" with { type: "json" };
import { systemRuntimePluginIds } from "#src/domain/architecture/system-seed.js";
import { REPOSITORY_AGENT_GUIDE } from "#src/infrastructure/generation/agent-guide.js";
import { createSystemClientRuntime } from "#src/infrastructure/generation/system-client-runtime.js";
import { createSystemPackageRuntime, systemContractSource, systemSchemas } from "#src/infrastructure/generation/system-package-runtime.js";
import { createSystemServerRuntime } from "#src/infrastructure/generation/system-server-runtime.js";
import { generatedTestSuite, generatedTestingSystem } from "#src/infrastructure/generation/testing-system-seed.js";

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const file = (path, content) => ({ kind: "file", path, content });
const schemaPath = "packages/contracts/src/v1.ts";

function systemDeclaration(design) {
  const route = "apps/api/src/modules/notes/presentation/http/notes-routes.ts";
  return {
    version: 1,
    scaffolding: { http: design.http, persistence: design.persistence,
      plugins: Object.fromEntries(systemRuntimePluginIds.map((id) => [id, design.integrations[id]])) },
    contracts: { "notes-v1": { owner: "contracts", publicEntry: "./v1", version: "1.0.0", schemas: Object.fromEntries(Object.keys(systemSchemas)
      .map((name) => [name, { export: name, source: schemaPath }])) } },
    operations: {
      "list-notes": { owner: "api", method: "GET", path: "/api/v1/notes", source: route, routeExport: "registerNotesRoutes",
        contract: { id: "notes-v1", schemas: { response: "notesResponseSchema" }, responseStatuses: [200] } },
      "create-note": { owner: "api", method: "POST", path: "/api/v1/notes", source: route, routeExport: "registerNotesRoutes",
        contract: { id: "notes-v1", schemas: { body: "createNoteBodySchema", response: "noteResponseSchema" }, responseStatuses: [200, 201] } },
    },
    consumers: { client: { owner: "client", contract: "notes-v1", publicEntry: "./v1", version: "1.0.0" } },
    artifacts: { "contract-document": { owner: "contracts", path: "packages/contracts/generated/contract-document.json",
      sources: [schemaPath], sourceFingerprint: `sha256:${seedContentFingerprint(JSON.stringify([{ path: schemaPath, content: systemContractSource }]))}` } },
    environment: { keys: {
      VITE_API_URL: { classification: "public", browserExports: ["client"], browserUses: ["client"] },
      DATABASE_URL: { classification: "secret", browserExports: [], browserUses: [] },
      JWT_SECRET: { classification: "secret", browserExports: [], browserUses: [] },
    } },
    authentication: { applications: { api: { active: design.integrations.auth } }, routes: {
      "list-notes": { access: design.integrations.auth ? "authenticated" : "public" },
      "create-note": { access: design.integrations.auth ? "authenticated" : "public" },
    } },
  };
}

function packagePolicy(sourceEntrypoints, allowedDependencies) {
  return materializeRepositoryTooling({ packagePolicy: { packages: { "@example/seed": {
    layout: "flat", sourceEntrypoints, allowedDependencies,
  } } } }).packagePolicy.packages["@example/seed"];
}

function repositoryConfig(design, serverArchitecture, clientArchitecture, serverDependencies) {
  const packageProjects = [
    "packages/contracts/tsconfig.json", "packages/contracts/tsconfig.tests.json",
    "packages/core/tsconfig.json", "packages/core/tsconfig.tests.json",
  ];
  const typecheckProjects = [...packageProjects, "apps/api/tsconfig.json", "apps/client/tsconfig.json", "tsconfig.tools.json"];
  const projectPorts = clientArchitecture?.extensions?.["ports-and-adapters"] ?? false;
  const notesPorts = clientArchitecture?.features?.notes?.extensions?.["ports-and-adapters"] ?? projectPorts;
  const materialized = materializeRepositoryTooling({
    architecture: { extensions: { "backend-integration": true, "global-styles": false, "ports-and-adapters": projectPorts },
      decisions: { "http-client": clientArchitecture?.decisions?.["http-client"] ?? "feature" },
      features: { notes: { extensions: { "ports-and-adapters": notesPorts } } } },
    applications: { client: { kind: "react-client", root: "apps/client", testing: null } },
    paths: { packages: "packages", tsconfig: "apps/client/tsconfig.json" },
    typescript: { lintProject: "apps/client/tsconfig.json", projects: typecheckProjects,
      manifest: ["apps/client/src/**/*.ts", "apps/client/src/**/*.tsx", "apps/api/src/**/*.ts", "apps/api/tests/**/*.ts", "apps/api/scripts/**/*.ts",
        "packages/*/src/**/*.ts", "packages/*/tests/**/*.ts", "scripts/**/*.ts"] },
    ignores: ["**/node_modules/**", "**/dist/**", "**/generated/**", "**/coverage/**"],
    tools: { eslint: { enabled: false }, typecheck: { enabled: true, projects: typecheckProjects },
    knip: { enabled: true, config: ".repoatlas/knip.json", project: "auto" } },
  }, { featureNames: ["notes"] });
  const response = (status) => ({ status, contentType: "application/json" });
  const route = (method, body, success) => ({ file: "src/modules/notes/presentation/http/notes-routes.ts", kind: "business",
    method, url: "/api/v1/notes", body, query: false, success: [response(success)], errors: [response(400), response(500)] });
  const architecture = { ...serverArchitecture, fastify: { version: 1, registration: "explicit",
    entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
    modules: Object.fromEntries(Object.keys(serverArchitecture.modules).map((id) => [id, `src/modules/${id}/index.ts`])), autoloadEntries: [],
    routes: fastifySeedRoutes([{ file: "src/app/plugins/health.ts", kind: "technical", method: "GET", url: "/health", body: false, query: false,
      success: [response(200)], errors: [] },
    { file: "src/app/plugins/health.ts", kind: "technical", method: "GET", url: "/ready", body: false, query: false,
      success: [response(200)], errors: [response(503)] }, route("GET", false, 200), route("POST", true, 201),
    ...(design.integrations.openapi ? [{ file: "src/app/assembly/build-app.ts", kind: "technical", method: "GET", url: "/openapi.json",
      body: false, query: false, success: [], errors: [] }] : [])], design.exposeHeadRoutes) } };
  const config = materializeRepositoryConfig({
    workspaces: Object.fromEntries([["client", "apps/client"], ["api", "apps/api"], ["contracts", "packages/contracts"], ["core", "packages/core"]]
      .map(([id, root]) => [id, { root, manifest: `${root}/package.json` }])),
    applications: {
      client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: ["notes"],
        architecture: materialized.architecture, testing: null, scaffolding: null, rules: {} },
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
      runnerVersion: runtimeCatalog.node.reference, cwd: "apps/api", files: ["tests/integration/notes-api.integration.test.ts"],
      environment: "node", prerequisites: buildPackages }),
    ...(design.persistence === "postgres" ? [generatedTestSuite({ id: "api-postgres-integration", owner: "application:api",
      kind: "integration", runner: "node-test", runnerVersion: runtimeCatalog.node.reference, cwd: "apps/api",
      files: ["tests/integration/postgres-repository.integration.test.ts"], environment: "node", prerequisites: buildPackages,
      environmentVariables: { DATABASE_URL: { classification: "secret", required: true } } })] : []),
    generatedTestSuite({ id: "client-unit", owner: "application:client", kind: "unit", runner: "node-test",
      runnerVersion: runtimeCatalog.node.reference, cwd: "apps/client", files: ["tests/src/**/*.unit.test.ts"], environment: "node" }),
    generatedTestSuite({ id: "contracts-unit", owner: "package:contracts", kind: "unit", runner: "node-test",
      runnerVersion: runtimeCatalog.node.reference, cwd: "packages/contracts", files: ["tests/src/**/*.unit.test.ts"], environment: "node",
      prerequisites: buildPackages }),
    generatedTestSuite({ id: "core-unit", owner: "package:core", kind: "unit", runner: "node-test",
      runnerVersion: runtimeCatalog.node.reference, cwd: "packages/core", files: ["tests/src/**/*.unit.test.ts"], environment: "node",
      prerequisites: buildPackages }),
  ];
  config.testingSystem = generatedTestingSystem(config, suites);
  return config;
}

function developmentSource() {
  return `import { spawn } from "node:child_process";
const children = [];
let stopping = false;
let forced;
function stop(code = 0) {
  if (stopping) return;
  stopping = true; process.exitCode = code;
  for (const child of children) child.kill("SIGTERM");
  forced = setTimeout(() => { for (const child of children) child.kill("SIGKILL"); }, 5000);
  forced.unref();
}
function start(args, cwd = ".", persistent = true, waitForWatch = false) {
  const child = spawn(process.execPath, args, { cwd,
    stdio: waitForWatch ? ["inherit", "pipe", "inherit"] : "inherit", env: process.env });
  children.push(child);
  child.once("error", () => stop(1));
  child.once("exit", (code) => {
    if (!stopping && (persistent || code !== 0)) stop(code || 1);
    if (children.every((item) => item.exitCode !== null || item.signalCode !== null)) clearTimeout(forced);
  });
  return new Promise((resolve) => {
    let timer;
    const done = (value) => { clearTimeout(timer); resolve(value); };
    if (waitForWatch) {
      let pending = "";
      timer = setTimeout(() => { process.stderr.write("Compiler watch startup timed out.\\n"); stop(1); done(false); }, 30000);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        process.stdout.write(chunk);
        const lines = (pending + chunk).split(/\\r?\\n/);
        pending = lines.pop() ?? "";
        for (const line of lines) {
          const completed = line.match(/Found (\\d+) errors?\\. Watching for file changes\\./);
          if (!completed) continue;
          if (Number(completed[1]) !== 0) { stop(1); done(false); }
          else done(!stopping);
        }
      });
    }
    child.once("exit", (code) => done(code === 0 && !stopping));
    child.once("error", () => done(false));
  });
}
process.once("SIGINT", () => stop());
process.once("SIGTERM", () => stop());
// TypeScript is pinned; English, plain completion messages gate each initial watch emit.
const watchFlags = ["--watch", "--preserveWatchOutput", "--pretty", "false", "--locale", "en"];
if (await start(["node_modules/@typescript/native/bin/tsc", "-b", "packages/contracts", "packages/core"], ".", false) &&
    await start(["node_modules/@typescript/native/bin/tsc", "-b", "packages/contracts", "packages/core", ...watchFlags], ".", true, true) &&
    await start(["../../node_modules/@typescript/native/bin/tsc", "-p", "tsconfig.build.json", ...watchFlags], "apps/api", true, true)) {
  void start(["--env-file-if-exists=.env", "--watch", "dist/src/app/bootstrap/main.js"], "apps/api");
  void start(["../../node_modules/vite/bin/vite.js", "--host", "127.0.0.1"], "apps/client");
}
`;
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

export function createSystemRuntime(design, serverArchitecture, clientArchitecture) {
  const backend = createSystemServerRuntime(design, serverArchitecture.modules);
  const config = repositoryConfig(design, serverArchitecture, clientArchitecture, backend.dependencies);
  const apiTs = { compilerOptions: { target: "ES2022", lib: ["ES2023"], module: "NodeNext", moduleResolution: "NodeNext",
    types: ["node"], rootDir: ".", outDir: "dist", noEmit: true, strict: true, exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true, verbatimModuleSyntax: true, skipLibCheck: true, esModuleInterop: true,
    allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true },
    include: ["src/**/*.ts", "tests/**/*.ts", "scripts/**/*.ts"], exclude: ["dist", "node_modules"] };
  const entries = [...createSystemPackageRuntime(), ...createSystemClientRuntime(design, config.applications.client.architecture), ...backend.entries,
    file("package.json", json({ name: "example-system", version: "1.0.0", private: true, type: "module", engines: { node: runtimeCatalog.node.engines },
      workspaces: ["packages/*", "apps/*"], scripts: {
        "build:packages": "npm run build --workspace @example/contracts && npm run build --workspace @example/core",
        build: "npm run build:packages && npm run build --workspace @example/api && npm run build --workspace @example/client",
        test: "npm run build:packages && npm test --workspaces --if-present",
        typecheck: "npm run build:packages && npm run typecheck --workspace @example/contracts && npm run typecheck --workspace @example/core && npm run typecheck --workspace @example/api && npm run typecheck --workspace @example/client && tsc --noEmit -p tsconfig.tools.json",
        dev: "node scripts/dev.mjs", start: "npm start --workspace @example/api", generate: "npm run build --workspace @example/contracts && node --import tsx scripts/generate.ts",
        check: "repoatlas check", "check:contracts": "repoatlas repo" },
      devDependencies: { "@example/contracts": "1.0.0", "@repoatlas/cli": "2.0.0", "@types/node": runtimeCatalog.devDependencies["@types/node"], knip: runtimeCatalog.rootDevDependencies.knip, tsx: runtimeCatalog.devDependencies.tsx,
        [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER } })),
    file("apps/api/package.json", json({ name: "@example/api", version: "1.0.0", private: true, type: "module",
      exports: { ".": "./dist/src/app/assembly/build-app.js" }, engines: { node: runtimeCatalog.node.engines }, scripts: {
        build: "tsc -p tsconfig.build.json", start: "node --env-file-if-exists=.env dist/src/app/bootstrap/main.js",
        dev: "node --env-file-if-exists=.env --import tsx --watch src/app/bootstrap/main.ts",
        test: "npm run build && node --test tests/integration/notes-api.integration.test.ts",
        ...(design.persistence === "postgres" ? { "test:postgres": "npm run build && node --test tests/integration/postgres-repository.integration.test.ts",
          migrate: "node --env-file-if-exists=.env --import tsx scripts/migrate.ts" } : {}), typecheck: "tsc --noEmit -p tsconfig.json" },
      dependencies: backend.dependencies, devDependencies: backend.devDependencies })),
    file("apps/api/tsconfig.json", json(apiTs)),
    file("tsconfig.tools.json", json({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true,
      types: ["node"], skipLibCheck: true }, include: ["scripts/**/*.ts"] })),
    file("apps/api/tsconfig.build.json", json({ extends: "./tsconfig.json", compilerOptions: { noEmit: false, sourceMap: true },
      include: ["src/**/*.ts"], exclude: ["scripts", "tests", "dist", "node_modules"] })),
    file(".repoatlas/config.yaml", json(config)),
    file(".repoatlas/AGENTS.md", REPOSITORY_AGENT_GUIDE),
    file(".repoatlas/knip.json", json({ workspaces: {
      ".": { entry: ["scripts/dev.mjs", "scripts/generate.ts"], project: ["scripts/**/*.{mjs,ts}"] },
      "apps/api": { entry: ["src/app/bootstrap/main.ts", ...Object.values(config.applications.api.architecture.fastify.modules), "tests/integration/notes-api.integration.test.ts",
        ...(design.persistence === "postgres" ? ["tests/integration/postgres-repository.integration.test.ts", "scripts/migrate.ts"] : [])],
        project: ["src/**/*.ts", "tests/**/*.ts", ...(design.persistence === "postgres" ? ["scripts/**/*.ts"] : [])] },
      "apps/client": { entry: ["src/app/main.tsx", "tests/src/**/*.unit.test.ts"], project: ["src/**/*.{ts,tsx}", "tests/src/**/*.unit.test.ts"] },
      "packages/contracts": { entry: ["src/v1.ts", "tests/src/**/*.unit.test.ts"], project: ["src/**/*.ts", "tests/src/**/*.unit.test.ts"] },
      "packages/core": { entry: ["src/index.ts", "tests/src/**/*.unit.test.ts"], project: ["src/**/*.ts", "tests/src/**/*.unit.test.ts"] },
    } })),
    file("packages/contracts/generated/contract-document.json", json({
      sourceFingerprint: config.system.artifacts["contract-document"].sourceFingerprint, version: "1.0.0", schemas: systemSchemas })),
    file("scripts/dev.mjs", developmentSource()), file("scripts/generate.ts", generatorSource()),
    file(".node-version", `${runtimeCatalog.node.reference}\n`),
    file(".gitignore", "node_modules/\n**/dist/\n**/*.tsbuildinfo\n.env\n**/.env\n"),
    file("README.md", `# Notes system\n\nNode ${runtimeCatalog.node.reference}. Run npm install, npm run build, npm test and npm run dev.\n\`repoatlas check\` runs the enabled repository checks. Other commands are listed in the [CLI reference](.repoatlas/AGENTS.md).\nClient: http://127.0.0.1:5173. API: http://127.0.0.1:3000; GET /health reports liveness; GET /ready checks dependency/schema readiness.\nDev watches built public workspace exports. npm start runs the emitted API. Stop dev with SIGINT/SIGTERM.\n\nTransport: ${design.http}; credentials are omitted. For CORS set CORS_ORIGIN and VITE_API_URL to the explicit origins.\nIntegrations: ${Object.entries(design.integrations).filter(([, enabled]) => enabled).map(([id]) => id).join(", ") || "none"}.\nAuth uses a JWT with tenant and subject claims; configure JWT_SECRET in the API process and enter a token in the client.\nDo not put secrets in VITE_ variables.\n\nPersistence: ${design.persistence}. PostgreSQL requires DATABASE_URL and the explicit npm run migrate --workspace @example/api deployment task.\nStart/check never migrate; readiness fails for an incompatible schema. npm run test:postgres --workspace @example/api requires a dedicated migrated test database.\nMemory state is local to each application instance. Request context, timeout, idempotency and retry limits are documented in docs/server-behavior.md.\n\nEdit packages/contracts/src/v1.ts for API v1; types, runtime validation and serialization share this schema.\nRun npm run generate explicitly and review the system artifact fingerprint printed by the generator. Check only verifies drift.\nA breaking v1 change requires consumer migration or a new explicit public subpath/endpoint; no implicit version fallback.\n`),
    file("docs/server-behavior.md", `# Server behavior contract\n\nEach request owns its tenant, subject, request ID and abort signal. The reference uses bearer JWT when auth is enabled; cookies and credentials are off.\nPOST idempotency is scoped to tenant and request key. A transaction stores the note and key atomically; conflicting reuse must not produce a second effect.\nThe PostgreSQL pool owns at most 10 clients: connection acquisition is bounded to 1500 ms, statement execution to 5000 ms, the driver query wait to 6000 ms, and lock waits to 1000 ms. There is no automatic retry. A caller may retry a failed write with the same tenant, key and payload; changing the payload for that key returns 409. Callers receive a stable sanitized error DTO. Client disconnect aborts in-flight work through the request signal; the adapter rolls back an uncommitted transaction and releases or destroys its owned connection. For active PostgreSQL queries the adapter attempts an explicit CancelRequest before destroying the connection. Each lease may open one temporary cancel channel and remains held through the cancel-channel wait and first query-settlement wait (1500 ms each). After destroying the connection, the final callback-settlement wait is bounded to 1500 ms; all three cleanup waits total at most 4500 ms. If cancel transport fails, connection destruction and the statement/query timeouts provide the bounded fallback. Memory checks the same abort signal before committing. Cancellation after a commit cannot undo that commit.\nWithout auth the explicit x-tenant-id header selects a tenant (default public); with auth only the signed tenantId claim is authoritative, and a subject claim is required. Request ID and abort signal remain request-local. Log redaction and response sanitization are separate tests; redaction covers the declared structured fields and is not a promise to sanitize arbitrary free-form strings.\nReadiness checks the declared database schema version. Migration is a separate deployment step; application startup, analyzer check and architecture apply do not invoke it.\nThe optional OpenAPI document route is declared technical; its runtime-generated document is checked by integration tests. The optional multipart example has explicit size limits and is not a general streaming/queue/WebSocket integration. Unrecognized wrappers require their own behavior tests.\n`),
  ];
  return { entries, config };
}
