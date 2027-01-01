/*
 * @scenario-id monoatlas-analyzer-repository-system-facts
 * @targets package:analyzer
 * @scenario requires a complete system declaration when present while permitting multiple contract versions per package
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: requires a complete system declaration when present while permitting multiple contract versions per package
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Ajv } from "ajv";
import { afterEach, describe, expect, it } from "vitest";

import { runWorkspaceSystemAnalysis } from "#src/features/analysis/composition/workspace-system-analysis.js";
import type { RepositorySystemConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { seedContentFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { evaluateSystemContracts } from "#src/features/architecture/domain/system-contract-evaluator.js";
import { repositorySystemSchema } from "#src/features/architecture/domain/system-model-schema.js";
import { validateRepositorySystemConfig } from "#src/features/architecture/domain/system-model.js";
import { collectRepositorySystemFacts } from "#src/features/repository/composition/operations/typescript-observations.js";
import { composeSystemRuleApplications } from "#src/features/rules/composition/system-rule-applications.js";

type Mutable<T> = { -readonly [Key in keyof T]: Mutable<T[Key]> };
type SystemFixture = ReturnType<typeof fixture>;
type ManifestEntries = Record<string, { source: string }>;
interface FixturePackage {
  id: string; workspaceId: string; name: string; root: string;
  capabilities?: ("browser" | "node" | "tooling")[];
  owner?: { kind: string; packageId: string; workspaceId: string };
  contract: { kind: string; entries: ManifestEntries };
}

// Exercise the system slice in isolation, including deliberately incomplete declarations.
function validateFixtureSystemConfig(value: { workspaces: object; applications: object; packages: object; system: object }) {
  return validateRepositorySystemConfig(value as Parameters<typeof validateRepositorySystemConfig>[0]);
}
function composeFixtureSystemApplications(model: SystemFixture["model"]) {
  return composeSystemRuleApplications(model as SystemFixture["model"] & Parameters<typeof composeSystemRuleApplications>[0]);
}
function runFixtureSystemAnalysis(input: {
  root: string; config: SystemFixture["model"] | { model: SystemFixture["model"] };
  graph?: Pick<NonNullable<Parameters<typeof runWorkspaceSystemAnalysis>[0]["graph"]>, "edges">;
  inventory: { files: (SystemFixture["inventory"]["files"][number] | null)[] }; command?: "check";
}) {
  return runWorkspaceSystemAnalysis(input as typeof input & Parameters<typeof runWorkspaceSystemAnalysis>[0]);
}

const roots: string[] = [];
const schemaPath = "packages/contracts/src/v1.ts";
const routePath = "apps/api/src/modules/notes/presentation/http/notes-routes.ts";
const clientPath = "apps/client/src/App.tsx";

function write(root: string, relative: string, content: string) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return content;
}

function listRouteSource(responseExpression: string, declarations: string[] = []) {
  return [
    'import { notesResponseSchema } from "@example/contracts/v1";',
    "export function registerNotesRoutes(app) {",
    ...declarations,
    `  app.get("/api/v1/notes", { schema: { response: ${responseExpression} } }, async () => []);`,
    "}",
    "",
  ].join("\n");
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-system-contracts-"));
  roots.push(root);
  const schemaSource = write(root, schemaPath, [
    "export const createNoteBodySchema = { type: 'object' } as const;",
    "export const notesResponseSchema = { type: 'array' } as const;",
    "export const noteResponseSchema = { type: 'object' } as const;",
    "export const errorSchema = { type: 'object' } as const;",
    "",
  ].join("\n"));
  write(root, routePath, [
    'import { createNoteBodySchema, notesResponseSchema, noteResponseSchema, errorSchema } from "@example/contracts/v1";',
    "export function registerNotesRoutes(app) {",
    '  app.get("/api/v1/notes", { schema: { response: { 200: notesResponseSchema } } }, async () => []);',
    '  app.post("/api/v1/notes", { schema: { body: createNoteBodySchema, response: { 200: noteResponseSchema, 201: noteResponseSchema, 400: errorSchema } } }, async () => ({}));',
    "}",
    "",
  ].join("\n"));
  write(root, clientPath, [
    'import { notesResponseSchema } from "@example/contracts/v1";',
    "void notesResponseSchema;",
    "export const endpoint = import.meta.env.VITE_API_URL;",
    "export const mode = import.meta.env.MODE;",
    "export const unknown = import.meta.env.VITE_UNKNOWN;",
    "",
  ].join("\n"));
  write(root, "packages/contracts/package.json", JSON.stringify({
    name: "@example/contracts", version: "2.6.0",
    exports: { "./v1": { types: "./src/v1.ts", import: "./src/v1.ts" } },
  }));
  write(root, "apps/client/package.json", JSON.stringify({
    name: "@example/client", dependencies: { "@example/contracts": "workspace:*" },
  }));

  const contracts = {
    "notes-v1": { owner: "contracts", publicEntry: "./v1", version: "1.0.0", schemas: {
      createNoteBodySchema: { export: "createNoteBodySchema", source: schemaPath },
      notesResponseSchema: { export: "notesResponseSchema", source: schemaPath },
      noteResponseSchema: { export: "noteResponseSchema", source: schemaPath },
      errorSchema: { export: "errorSchema", source: schemaPath },
    } },
    "notes-v2": { owner: "contracts", publicEntry: "./v1", version: "2.0.0", schemas: {
      createNoteBodySchema: { export: "createNoteBodySchema", source: schemaPath },
      notesResponseSchema: { export: "notesResponseSchema", source: schemaPath },
      noteResponseSchema: { export: "noteResponseSchema", source: schemaPath },
      errorSchema: { export: "errorSchema", source: schemaPath },
    } },
  };
  const fingerprint = `sha256:${seedContentFingerprint(JSON.stringify([{ path: schemaPath, content: schemaSource }]))}`;
  const artifactPath = "packages/contracts/generated/contract-document.json";
  write(root, artifactPath, `${JSON.stringify({ sourceFingerprint: fingerprint }, null, 2)}\n`);
  const model = {
    tooling: { rules: {} },
    workspaces: [
      { id: "api-workspace", root: "apps/api" },
      { id: "client-workspace", root: "apps/client" },
      { id: "contracts-workspace", root: "packages/contracts" },
    ],
    applications: [
      { id: "api", root: "apps/api", workspaceId: "api-workspace", profile: { id: "node-server" },
        architecture: { fastify: { version: 1, options: { jwt: { secretEnv: "JWT_SECRET" } } } }, rules: {} },
      { id: "client", root: "apps/client", workspaceId: "client-workspace", profile: { id: "react-client" }, rules: {} },
    ],
    packages: [{ id: "contracts", name: "@example/contracts", root: "packages/contracts", workspaceId: "contracts-workspace",
      contract: { kind: "contracts", entries: { "./v1": { source: "src/v1.ts" } } } }] as FixturePackage[],
    system: {
      version: 1,
      contracts,
      operations: {
        "list-notes": { owner: "api", method: "GET", path: "/api/v1/notes", source: routePath,
          routeExport: "registerNotesRoutes", contract: { id: "notes-v1", responseStatuses: [200], schemas: { response: "notesResponseSchema" } } },
        "create-note": { owner: "api", method: "POST", path: "/api/v1/notes", source: routePath,
          routeExport: "registerNotesRoutes", contract: { id: "notes-v1", responseStatuses: [200, 201],
            schemas: { body: "createNoteBodySchema", response: "noteResponseSchema" } } },
      },
      consumers: { client: { owner: "client", contract: "notes-v1", publicEntry: "./v1", version: "1.0.0" } },
      artifacts: { "contract-document": { owner: { kind: "package", id: "contracts" }, path: artifactPath, sources: [schemaPath], sourceFingerprint: fingerprint } },
      environment: { keys: {
        VITE_API_URL: { classification: "public", browserExports: ["client"], browserUses: ["client"] },
        VITE_SECRET: { classification: "secret", browserExports: ["client"], browserUses: [] },
      } },
      authentication: { applications: { api: { active: true } }, routes: {} },
    } satisfies RepositorySystemConfig as Mutable<RepositorySystemConfig>,
  };
  const inventory: { files: { path: string; testOnly?: boolean; owner?: { applicationId?: string; packageId?: string } }[] } = { files: [
    { path: routePath, owner: { applicationId: "api" } },
    { path: clientPath, owner: { applicationId: "client" } },
  ] };
  const authored = {
    workspaces: {
      api: { root: "apps/api" }, client: { root: "apps/client" }, contracts: { root: "packages/contracts" },
    } as Record<string, { root: string }>,
    applications: {
      api: { workspaceId: "api", profile: { id: "node-server" }, architecture: { fastify: { version: 1,
        options: { jwt: { secretEnv: "JWT_SECRET" } } } } },
      client: { workspaceId: "client", profile: { id: "react-client" } },
    },
    packages: { contracts: { workspaceId: "contracts", contract: { kind: "contracts", entries: { "./v1": { source: "src/v1.ts" } } } } },
    system: structuredClone(model.system),
  };
  return { root, model, inventory, authored: { ...authored, packages: authored.packages as Record<string, { workspaceId: string; contract: FixturePackage["contract"] }> }, schemaSource };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("optional system contract declaration", () => {
  it("requires a complete system declaration when present while permitting multiple contract versions per package", () => {
    const validate = new Ajv({ allErrors: true }).compile(repositorySystemSchema);
    const { authored } = fixture();
    expect(validate(authored.system)).toBe(true);
    expect(validate({ ...authored.system, authentication: undefined })).toBe(false);
    const legacyArtifactOwner = structuredClone(authored.system);
    Object.assign(legacyArtifactOwner.artifacts["contract-document"], { owner: "contracts" });
    expect(validate(legacyArtifactOwner)).toBe(false);
    expect(validateFixtureSystemConfig(authored)).toEqual([]);

    const missingSelector = structuredClone(authored);
    Reflect.deleteProperty(missingSelector.system.operations["list-notes"].contract, "responseStatuses");
    expect(validate(missingSelector.system)).toBe(false);

    const emptySelector = structuredClone(authored);
    emptySelector.system.operations["list-notes"].contract.responseStatuses = [];
    expect(validateFixtureSystemConfig(emptySelector).some(({ code, field }) =>
      code === "missing-response-status-selector" && field === "system.operations.list-notes.contract.responseStatuses")).toBe(true);

    const invalidStatus = structuredClone(authored);
    invalidStatus.system.operations["list-notes"].contract.responseStatuses = [99];
    expect(validate(invalidStatus.system)).toBe(false);
    expect(validateFixtureSystemConfig(invalidStatus).some(({ code }) => code === "invalid-response-status")).toBe(true);

    const unexpectedSelector = structuredClone(authored);
    delete unexpectedSelector.system.operations["list-notes"].contract.schemas.response;
    unexpectedSelector.system.operations["list-notes"].contract.responseStatuses = [200];
    expect(validateFixtureSystemConfig(unexpectedSelector).some(({ code }) => code === "unexpected-response-status-selector")).toBe(true);

    const noResponse = structuredClone(authored);
    delete noResponse.system.operations["list-notes"].contract.schemas.response;
    noResponse.system.operations["list-notes"].contract.schemas.body = "createNoteBodySchema";
    noResponse.system.operations["list-notes"].contract.responseStatuses = [];
    expect(validate(noResponse.system)).toBe(true);
    expect(validateFixtureSystemConfig(noResponse)).toEqual([]);
  });

  it("recognizes canonical route schema imports, supported consumer entries, and deterministic artifacts", () => {
    const { root, model, inventory } = fixture();
    const facts = collectRepositorySystemFacts({ root, model, inventory });
    expect(facts.operations["list-notes"]).toMatchObject({ status: "passed", responseStatuses: [200] });
    expect(facts.operations["create-note"]).toMatchObject({ status: "passed", responseStatuses: [200, 201] });
    expect(facts.consumers.client.status).toBe("passed");
    expect(facts.artifacts["contract-document"].status).toBe("passed");
    expect(("uses" in facts.environment.client ? facts.environment.client.uses : undefined)).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "VITE_API_URL", builtIn: false }),
      expect.objectContaining({ key: "MODE", builtIn: true }),
    ]));
    expect(("uses" in facts.environment.client ? facts.environment.client.uses : undefined)?.some(({ key }) => key === "VITE_UNKNOWN")).toBe(true);
  });

  it("creates a separate authenticated-operation obligation for the generated Notes scope and preserves unknown wrappers", () => {
    const { root, model, inventory } = fixture();
    model.system.authentication.routes["list-notes"] = { access: "authenticated" };
    model.applications.find(({ id }) => id === "api")!.rules = { "AUTH-002": { severity: "warning" } };
    const scopePath = "apps/api/src/modules/notes/notes-composition.ts";
    const securedScope = `export function registerNotes(app) {
  app.register(async function authenticatedNotesScope(scope) {
    scope.addHook("preHandler", async (request, reply) => {
      try { await request.jwtVerify(); } catch { return reply.code(401).send(); }
    });
    await scope.register(registerNotesModule);
  });
}
`;
    write(root, scopePath, securedScope);
    inventory.files.push({ path: scopePath, owner: { applicationId: "api" } });

    let result = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(result.ruleApplications).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "AUTH-002", repositoryOwner: { kind: "application", applicationId: "api" },
        target: expect.objectContaining({ id: "system:operation-authentication:list-notes" }),
        execution: { status: "passed" } }),
    ]));
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "AUTH-002")).toEqual([]);

    model.system.authentication.routes["list-notes"] = { access: "role-based" };
    result = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(result.ruleApplications).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "AUTH-002", origins: [{ kind: "system-operation-authentication", id: "list-notes" }],
        execution: { status: "passed" } }),
    ]));
    expect(result.limitations).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "AUTH-002", reason: expect.stringContaining("does not verify role-based authorization") }),
    ]));
    model.system.authentication.routes["list-notes"] = { access: "authenticated" };

    write(root, scopePath, securedScope.replace("await request.jwtVerify();", "await request.decodeToken();"));
    result = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "AUTH-002", severity: "warning", message: expect.stringContaining("does not call request.jwtVerify()") }),
    ]));

    write(root, scopePath, securedScope.replace("authenticatedNotesScope", "customNotesWrapper"));
    result = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(result.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "AUTH-002", reason: expect.stringContaining("Could not statically establish") }),
    ]));
  });

  it("requires the canonical schema at every selected response status instead of any response-map branch", () => {
    const { root, model, inventory } = fixture();
    write(root, routePath, listRouteSource("{ 200: { type: 'array' }, 500: notesResponseSchema }"));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"])
      .toMatchObject({ status: "violation", responseStatuses: [200], reason: expect.stringContaining("response[200]") });

    model.system.operations["list-notes"].contract.responseStatuses = [200, 201];
    write(root, routePath, listRouteSource("{ 200: notesResponseSchema, 201: { type: 'array' }, 500: notesResponseSchema }"));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"])
      .toMatchObject({ status: "violation", responseStatuses: [200, 201], reason: expect.stringContaining("response[200, 201]") });
  });

  it("does not infer a response-status selector when a response schema has no selector", () => {
    const { root, model, inventory } = fixture();
    model.system.operations["list-notes"].contract.responseStatuses = [];
    write(root, routePath, listRouteSource("{ 200: notesResponseSchema }"));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"]).toMatchObject({ status: "unknown" });
  });

  it("ignores unselected response statuses and uses a static default only when the exact status is absent", () => {
    const { root, model, inventory } = fixture();
    write(root, routePath, listRouteSource("{ 200: notesResponseSchema, 500: { type: 'object' } }"));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"].status).toBe("passed");

    write(root, routePath, listRouteSource("{ default: notesResponseSchema }"));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"].status).toBe("passed");

    write(root, routePath, listRouteSource("{ 200: { type: 'array' }, default: notesResponseSchema }"));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"].status).toBe("violation");
  });

  it.each([
    ["computed status keys", "{ [statusCode]: notesResponseSchema }", ["  const statusCode = 200;"]],
    ["spreads that may override a selected status", "{ 200: notesResponseSchema, ...responseOverrides }", ["  const responseOverrides = { 200: errorSchema };"]],
    ["status-class branches", "{ '2xx': notesResponseSchema }", []],
  ])("returns unknown for %s instead of inferring a canonical selected response", (_label, response, declarations) => {
    const { root, model, inventory } = fixture();
    write(root, routePath, listRouteSource(response, declarations));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"].status).toBe("unknown");
  });

  it("allows a single application to declare and consume two contract versions from separate public entries", () => {
    const { root, model, inventory, authored } = fixture();
    const v2Source = "export { notesResponseSchema } from './v1.js';\n";
    write(root, "packages/contracts/src/v2.ts", v2Source);
    write(root, "packages/contracts/package.json", JSON.stringify({
      name: "@example/contracts", version: "2.6.0",
      exports: {
        "./v1": { types: "./src/v1.ts", import: "./src/v1.ts" },
        "./v2": { types: "./src/v2.ts", import: "./src/v2.ts" },
      },
    }));
    write(root, clientPath, [
      'import { notesResponseSchema as v1Schema } from "@example/contracts/v1";',
      'import { notesResponseSchema as v2Schema } from "@example/contracts/v2";',
      "void v1Schema; void v2Schema;",
      "",
    ].join("\n"));
    model.packages[0].contract.entries["./v2"] = { source: "src/v2.ts" };
    model.system.contracts["notes-v2"].publicEntry = "./v2";
    model.system.consumers["client-v2"] = {
      owner: "client", contract: "notes-v2", publicEntry: "./v2", version: "2.0.0",
    };
    authored.packages.contracts.contract.entries["./v2"] = { source: "src/v2.ts" };
    authored.system.contracts["notes-v2"].publicEntry = "./v2";
    authored.system.consumers["client-v2"] = {
      owner: "client", contract: "notes-v2", publicEntry: "./v2", version: "2.0.0",
    };
    expect(validateFixtureSystemConfig(authored)).toEqual([]);
    const facts = collectRepositorySystemFacts({ root, model, inventory });
    expect(facts.consumers.client.status).toBe("passed");
    expect(facts.consumers["client-v2"].status).toBe("passed");
  });

  it("checks Node and browser consumers against their own conditional export and version", () => {
    const { root, model, inventory, authored } = fixture();
    const declaration = { owner: "api", contract: "notes-v1", publicEntry: "./v1", version: "1.0.0" };
    authored.system.consumers.api = declaration;
    model.system.consumers.api = { ...declaration };
    expect(validateFixtureSystemConfig(authored)).toEqual([]);
    const unknownOwner = structuredClone(authored);
    unknownOwner.system.consumers.api.owner = "contracts";
    expect(validateFixtureSystemConfig(unknownOwner)).toContainEqual(expect.objectContaining({ code: "unknown-consumer-application" }));

    write(root, "apps/api/package.json", JSON.stringify({ name: "@example/api", dependencies: { "@example/contracts": "*" } }));
    const sibling = "apps/api/private-tool/src/index.ts";
    write(root, sibling, 'import { anything } from "@example/contracts/private"; void anything;');
    inventory.files.push({ path: sibling, owner: { packageId: "private-tool" } });
    const setBrowserTarget = (browser: string | null) => write(root, "packages/contracts/package.json", JSON.stringify({
      name: "@example/contracts", version: "2.6.0", exports: { "./v1": { types: "./src/v1.ts", browser, node: "./src/v1.ts" } },
    }));
    setBrowserTarget(null);
    const nodeOnly = collectRepositorySystemFacts({ root, model, inventory });
    expect(nodeOnly.consumers.api).toMatchObject({ status: "passed", expectedSpecifier: "@example/contracts/v1" });
    expect(nodeOnly.consumers.client).toMatchObject({ status: "violation" });

    setBrowserTarget("./src/v1.ts");
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.client.status).toBe("passed");
    model.system.consumers.api.version = "2.0.0";
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.api).toMatchObject({
      status: "violation", reasons: [expect.stringContaining("supported version is 1.0.0")],
    });
    model.applications.find(({ id }) => id === "api")!.rules = { "API-009": { severity: "warn" } };
    const applications = composeFixtureSystemApplications(model);
    expect(applications.find(({ ruleId, owner }) => ruleId === "API-009" && owner === "api")?.controls.severity).toBe("warning");
  });

  it("checks package consumers through their Node manifest and public contract entry", () => {
    const { root, model, inventory, authored } = fixture();
    const sourcePath = "packages/sdk/src/client.ts";
    write(root, "packages/sdk/package.json", JSON.stringify({
      name: "@example/sdk", dependencies: { "@example/contracts": "^2.6.0" },
    }));
    write(root, sourcePath, 'import { notesResponseSchema } from "@example/contracts/v1"; void notesResponseSchema;\n');
    model.packages.push({ id: "sdk", name: "@example/sdk", root: "packages/sdk", workspaceId: "sdk-workspace", capabilities: ["node"],
      contract: { kind: "pure", entries: {} } });
    inventory.files.push({ path: sourcePath, owner: { packageId: "sdk" } });
    authored.workspaces.sdk = { root: "packages/sdk" };
    authored.packages.sdk = { workspaceId: "sdk", contract: { kind: "pure", entries: {} } };
    const declaration = { ownerKind: "package" as const, owner: "sdk", contract: "notes-v1", publicEntry: "./v1", version: "1.0.0" };
    model.system.consumers.sdk = declaration;
    authored.system.consumers.sdk = declaration;

    expect(validateFixtureSystemConfig(authored)).toEqual([]);
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.sdk).toMatchObject({
      status: "passed", expectedSpecifier: "@example/contracts/v1",
    });
    write(root, "packages/contracts/package.json", JSON.stringify({
      name: "@example/contracts", version: "2.6.0",
      exports: { "./v1": { types: "./src/v1.ts", node: "./src/v1.ts", browser: null } },
    }));
    model.packages.find(({ id }) => id === "sdk")!.capabilities = ["browser"];
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.sdk).toMatchObject({
      status: "violation", reasons: [expect.stringContaining("usable browser and types target")],
    });
    model.packages.find(({ id }) => id === "sdk")!.capabilities = ["node"];
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.sdk.status).toBe("passed");
    const application = composeFixtureSystemApplications(model).find(({ ruleId, repositoryScope }) =>
      ruleId === "API-009" && repositoryScope.kind === "package" && repositoryScope.packageId === "sdk");
    expect(application).toBeDefined();

    model.system.consumers.sdk.version = "2.0.0";
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.sdk).toMatchObject({
      status: "violation", reasons: [expect.stringContaining("supported version is 1.0.0")],
    });
    model.system.consumers.sdk.version = "1.0.0";
    write(root, sourcePath, 'import { notesResponseSchema } from "@example/contracts/private"; void notesResponseSchema;\n');
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.sdk).toMatchObject({
      status: "violation", reasons: [expect.stringContaining("non-canonical contract package path")],
    });
  });

  it("qualifies system rule applications when an application and package share an ID", () => {
    const { root, model, inventory } = fixture();
    model.packages.push({ id: "api", name: "@example/api-contracts", root: "packages/api", workspaceId: "api-package",
      owner: { kind: "package", packageId: "api", workspaceId: "api-package" },
      contract: { kind: "contracts", entries: { "./v1": { source: "src/v1.ts" } } } });
    model.system.artifacts.applicationDocument = {
      owner: { kind: "application", id: "api" }, path: "apps/api/generated/openapi.json", sources: [routePath],
      sourceFingerprint: model.system.artifacts["contract-document"].sourceFingerprint,
    };
    model.system.artifacts.packageDocument = {
      owner: { kind: "package", id: "api" }, path: "packages/api/generated/contracts.json", sources: ["packages/api/src/v1.ts"],
      sourceFingerprint: model.system.artifacts["contract-document"].sourceFingerprint,
    };

    const applications = composeFixtureSystemApplications(model).filter(({ ruleId }) => ruleId === "ARTIFACT-001");
    const applicationDocument = applications.find(({ origins }) => (origins[0] as { id: string }).id === "applicationDocument");
    const packageDocument = applications.find(({ origins }) => (origins[0] as { id: string }).id === "packageDocument");
    expect(applicationDocument).toMatchObject({ repositoryScope: { kind: "application", applicationId: "api" },
      repositoryOwner: { kind: "application", applicationId: "api" } });
    expect(packageDocument).toMatchObject({ repositoryScope: { kind: "package", packageId: "api" },
      repositoryOwner: { kind: "package", packageId: "api" } });
    if (!applicationDocument || !packageDocument) throw new Error("Missing artifact rule applications");
    expect(applicationDocument.id).not.toBe(packageDocument.id);

    const authored = structuredClone(fixture().authored);
    authored.workspaces["api-package"] = { root: "packages/api" };
    authored.packages.api = { workspaceId: "api-package", contract: { kind: "contracts", entries: { "./v1": { source: "src/v1.ts" } } } };
    authored.system.artifacts.applicationDocument = structuredClone(model.system.artifacts.applicationDocument);
    authored.system.artifacts.packageDocument = structuredClone(model.system.artifacts.packageDocument);
    expect(validateFixtureSystemConfig(authored)).toEqual([]);

    const result = runFixtureSystemAnalysis({ root, config: model, inventory });
    const applicationEvidence = result.execution.find((entry) => "ruleApplicationId" in entry && entry.ruleApplicationId === applicationDocument.id);
    const packageEvidence = result.execution.find((entry) => "ruleApplicationId" in entry && entry.ruleApplicationId === packageDocument.id);
    expect(applicationEvidence?.owner).toEqual(applicationDocument.repositoryOwner);
    expect(packageEvidence?.owner).toEqual(packageDocument.repositoryOwner);
    expect(result.ruleApplications.find(({ id }) => id === applicationDocument.id)?.execution?.status).toBe("violations");
    expect(result.ruleApplications.find(({ id }) => id === packageDocument.id)?.execution?.status).toBe("violations");
    expect(applicationEvidence?.status).toBe("completed");
    expect(packageEvidence?.status).toBe("completed");
  });

  it("accepts a qualified artifact owned by a root workspace", () => {
    const config = {
      workspaces: { api: { root: "." } },
      applications: { api: { workspaceId: "api", profile: { id: "react-client" }, architecture: {} } },
      packages: {},
      system: {
        contracts: {}, operations: {}, consumers: {},
        artifacts: { bundle: { owner: { kind: "application", id: "api" },
          path: "src/generated.json", sources: ["src/schema.ts"], sourceFingerprint: `sha256:${"a".repeat(64)}` } },
        environment: { keys: {} }, authentication: { applications: {}, routes: {} },
      },
    };
    expect(validateFixtureSystemConfig(config)).toEqual([]);
  });

  it("reports actual schema-binding drift, generated artifact drift, undeclared browser keys, and missing access declarations", () => {
    const { root, model, inventory, schemaSource } = fixture();
    write(root, routePath, [
      'import { createNoteBodySchema, notesResponseSchema, noteResponseSchema, errorSchema } from "@example/contracts/v1";',
      "export function registerNotesRoutes(app) {",
      '  app.get("/api/v1/notes", { schema: { response: { 200: { type: "array" } } } }, async () => []);',
      '  app.post("/api/v1/notes", { schema: { body: createNoteBodySchema, response: { 201: noteResponseSchema, 400: errorSchema } } }, async () => ({}));',
      "}",
      "",
    ].join("\n"));
    write(root, schemaPath, `${schemaSource}\nexport const anotherSchema = true;\n`);
    write(root, clientPath, 'import { notesResponseSchema } from "@example/contracts/v1";\nvoid notesResponseSchema;\nexport const unknown = import.meta.env.VITE_NOT_DECLARED;\n');
    const facts = collectRepositorySystemFacts({ root, model, inventory });
    const applications = composeFixtureSystemApplications(model);
    const result = evaluateSystemContracts({ model, applications, facts });
    expect(facts.operations["list-notes"].status).toBe("violation");
    expect(facts.artifacts["contract-document"].status).toBe("violation");
    expect(result.findings.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining([
      "API-008", "ARTIFACT-001", "ENV-001", "ENV-002", "AUTH-001",
    ]));
    expect(result.unknown).toEqual([]);
    expect(result.findings.filter(({ ruleId }) => ruleId === "AUTH-001")).toHaveLength(2);
    expect(result.findings.filter(({ ruleId }) => ruleId === "API-009")).toHaveLength(0);
  });

  it("does not let type-only imports prove a runtime route schema binding", () => {
    const { root, model, inventory } = fixture();
    write(root, routePath, [
      'import type { notesResponseSchema } from "@example/contracts/v1";',
      "export function registerNotesRoutes(app) {",
      '  app.get("/api/v1/notes", { schema: { response: { 200: notesResponseSchema } } }, async () => []);',
      "}",
      "",
    ].join("\n"));
    const facts = collectRepositorySystemFacts({ root, model, inventory });
    expect(facts.operations["list-notes"].status).toBe("violation");
  });

  it("returns unknown when an imported schema is shadowed or passed through a wrapper", () => {
    const { root, model, inventory } = fixture();
    const shadowed = [
      'import { notesResponseSchema } from "@example/contracts/v1";',
      "export function registerNotesRoutes(app, notesResponseSchema) {",
      '  app.get("/api/v1/notes", { schema: { response: { 200: notesResponseSchema } } }, async () => []);',
      "}",
      "",
    ].join("\n");
    write(root, routePath, shadowed);
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"].status).toBe("unknown");

    const wrapped = [
      'import { notesResponseSchema } from "@example/contracts/v1";',
      "const wrapSchema = (schema) => schema;",
      "export function registerNotesRoutes(app) {",
      '  app.get("/api/v1/notes", { schema: { response: { 200: wrapSchema(notesResponseSchema) } } }, async () => []);',
      "}",
      "",
    ].join("\n");
    write(root, routePath, wrapped);
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"].status).toBe("unknown");
  });

  it("returns unknown for canonical namespace schema access instead of claiming the schema is absent", () => {
    const { root, model, inventory } = fixture();
    write(root, routePath, [
      'import * as ContractSchemas from "@example/contracts/v1";',
      "export function registerNotesRoutes(app) {",
      '  app.get("/api/v1/notes", { schema: { response: { 200: ContractSchemas.notesResponseSchema } } }, async () => []);',
      "}",
      "",
    ].join("\n"));
    expect(collectRepositorySystemFacts({ root, model, inventory }).operations["list-notes"])
      .toMatchObject({ status: "unknown" });
  });

  it("rejects a package export blocked by null even when the dependency and specifier are present", () => {
    const { root, model, inventory } = fixture();
    write(root, "packages/contracts/package.json", JSON.stringify({
      name: "@example/contracts", version: "2.6.0", exports: { "./v1": null },
    }));
    expect(collectRepositorySystemFacts({ root, model, inventory }).consumers.client)
      .toMatchObject({ status: "violation" });
  });

  it("does not accept test-only imports as consumer evidence or browser environment use", () => {
    const { root, model, inventory } = fixture();
    const testPath = "apps/client/tests/contract.test.ts";
    write(root, clientPath, "export const clientLoaded = true;\n");
    write(root, testPath, [
      'import { notesResponseSchema } from "@example/contracts/v1";',
      "void notesResponseSchema;",
      "export const key = import.meta.env.VITE_TEST_ONLY;",
      "",
    ].join("\n"));
    inventory.files.push({ path: testPath, testOnly: true });
    const facts = collectRepositorySystemFacts({ root, model, inventory });
    expect(facts.consumers.client.status).toBe("violation");
    expect(("uses" in facts.environment.client ? facts.environment.client.uses : undefined)?.some(({ key }) => key === "VITE_TEST_ONLY")).toBe(false);
  });

  it("keeps computed consumer imports unknown rather than treating them as evidence", () => {
    const { root, model, inventory } = fixture();
    write(root, clientPath, 'const packageName = "@example/contracts/v1"; import(packageName);\n');
    const facts = collectRepositorySystemFacts({ root, model, inventory });
    expect(facts.consumers.client.status).toBe("unknown");
    expect(("unknown" in facts.consumers.client ? facts.consumers.client.unknown : undefined)).toContain(
      "Consumer source contains a computed dynamic import whose package target cannot be checked statically.",
    );
  });

  it("marks aliased, destructured, and computed browser environment access unknown", () => {
    const { root, model, inventory } = fixture();
    write(root, clientPath, [
      "const env = import.meta.env;",
      "const { VITE_SECRET } = import.meta.env;",
      "const dynamicKey = env[globalThis.key];",
      "void VITE_SECRET; void dynamicKey;",
      "",
    ].join("\n"));
    const facts = collectRepositorySystemFacts({ root, model, inventory });
    expect(("unknown" in facts.environment.client ? facts.environment.client.unknown.length : undefined)).toBeGreaterThanOrEqual(2);
    expect(("uses" in facts.environment.client ? facts.environment.client.uses : undefined)).toEqual([]);
  });

  it("distinguishes missing, malformed, and drifted generated artifacts", () => {
    const { root, model, inventory } = fixture();
    const artifact = model.system.artifacts["contract-document"];
    fs.unlinkSync(path.join(root, artifact.path));
    expect(collectRepositorySystemFacts({ root, model, inventory }).artifacts["contract-document"])
      .toMatchObject({ status: "violation", reasonCode: "missing-artifact" });

    write(root, artifact.path, "not json\n");
    expect(collectRepositorySystemFacts({ root, model, inventory }).artifacts["contract-document"])
      .toMatchObject({ status: "violation", reasonCode: "malformed-artifact" });

    write(root, artifact.path, JSON.stringify({ sourceFingerprint: `sha256:${"0".repeat(64)}` }));
    const driftedFacts = collectRepositorySystemFacts({ root, model, inventory });
    expect(driftedFacts.artifacts["contract-document"])
      .toMatchObject({ status: "violation", reasonCode: "artifact-drift" });
    const evaluated = evaluateSystemContracts({ model, applications: composeFixtureSystemApplications(model), facts: driftedFacts });
    expect(evaluated.findings.find(({ ruleId }) => ruleId === "ARTIFACT-001")!.path).toBe(artifact.path);
  });

  it("returns failed execution with errors for unreadable or syntactically invalid source", () => {
    const { root, model, inventory } = fixture();
    write(root, routePath, "export function registerNotesRoutes( {\n");
    const parseResult = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(parseResult.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "source-parse-error", field: routePath }),
    ]));
    expect(parseResult.execution.some(({ status }) => status === "failed")).toBe(true);

    fs.unlinkSync(path.join(root, routePath));
    fs.mkdirSync(path.join(root, routePath), { recursive: true });
    const readResult = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(readResult.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "read-error", field: routePath }),
    ]));
    expect(readResult.execution.some(({ status }) => status === "failed")).toBe(true);
  });

  it("checks a transitive package read separately for each browser host and skips erased or Node edges", () => {
    const { root, model, inventory } = fixture();
    const other = "apps/other/src/main.ts";
    model.applications.push({ id: "other", profile: { id: "react-client" }, workspaceId: "other", root: "apps/other", rules: {} });
    write(root, other, "export {};");
    inventory.files.push({ path: other, owner: { applicationId: "other" } });
    const read = "packages/contracts/src/read.ts";
    const ignored = "packages/contracts/src/node.ts";
    write(root, read, "export const key = import.meta.env.VITE_API_URL;");
    write(root, ignored, "export const hidden = import.meta.env.VITE_HIDDEN;");
    for (const file of [schemaPath, read, ignored]) inventory.files.push({ path: file, owner: { packageId: "contracts" } });
    const edge = (path: string, sourceTarget: string, runtime = "value", host = "browser") =>
      ({ path, sourceTarget, runtime, host, status: "resolved" });
    const graph = { edges: [edge(clientPath, schemaPath), edge(other, schemaPath), edge(schemaPath, read),
      edge(read, schemaPath), edge(schemaPath, ignored, "erased"), edge(read, ignored, "value", "node")] };
    const run = () => runFixtureSystemAnalysis({ root, config: { model }, inventory, graph });
    const result = run();
    expect(result.diagnostics.filter(({ ruleId, location }) => ruleId === "ENV-002" && location?.file === read))
      .toMatchObject([{ message: expect.stringContaining("other"), location: { line: 1 } }]);
    expect(result.observedPaths).not.toContain(ignored);
    expect(result.execution.filter(({ ruleId, scope }) => ruleId === "ENV-002" && scope.paths.includes(read))).toHaveLength(2);
    model.applications.find(({ id }) => id === "other")!.rules = { "ENV-002": { exceptions: [read] } };
    expect(run().diagnostics.filter(({ location }) => location?.file === read)).toEqual([]);
  });

  it("keeps separate declarations at the same path from multiplying each other's findings", () => {
    const { root, model, inventory } = fixture();
    model.system.environment.keys.ANOTHER = { classification: "secret", browserExports: ["client"], browserUses: [] };
    const result = runFixtureSystemAnalysis({ root, config: { model }, inventory });
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "ENV-001")).toHaveLength(2);
  });

  it("preserves unknown evidence for dynamic browser environment keys and honors per-rule controls", () => {
    const { root, model, inventory } = fixture();
    write(root, routePath, [
      'import { notesResponseSchema } from "@example/contracts/v1";',
      "export function registerNotesRoutes(app) {",
      '  app.get("/api/v1/notes", { schema: { response: { 200: { type: "array" } } } }, async () => []);',
      "}",
      "",
    ].join("\n"));
    write(root, clientPath, "const key = `VITE_${name}`; export const value = import.meta.env[key];\n");
    model.tooling.rules = {
      "API-008": { severity: "warning" },
      "AUTH-001": false,
      "ENV-001": { exceptions: ["apps/client"] },
      "ENV-002": { severity: "warning" },
    };
    const result = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "AUTH-001")).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "ENV-001")).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "API-008").every(({ severity }) => severity === "warning")).toBe(true);
    expect(result.unknown.some(({ ruleId, reason }) => ruleId === "ENV-002" && /Computed/.test(reason))).toBe(true);
    expect(result.execution.some(({ ruleId, status }) => ruleId === "AUTH-001" && status === "disabled")).toBe(true);
    expect(result.ruleApplications.filter(({ ruleId }) => ruleId === "AUTH-001").every(({ execution }) => execution?.status === "disabled")).toBe(true);
  });

  it("converts a checker failure into error evidence instead of claiming a pass", () => {
    const { root, model } = fixture();
    const result = runFixtureSystemAnalysis({ root, config: { model }, inventory: { files: [null] }, command: "check" });
    expect(result.status).toBe("error");
    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ stage: "system-contract-analysis", code: "checker-error" })]));
    expect(result.execution.some(({ status }) => status === "failed")).toBe(true);
  });

  it("scopes source collection and parser failures to enabled, non-excepted rule applications", () => {
    const { root, model, inventory } = fixture();
    write(root, clientPath, "const broken = ;\n");
    model.applications.find(({ id }) => id === "client")!.rules = { "ENV-002": false };

    const partiallyEnabled = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(partiallyEnabled.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "API-009", code: "source-parse-error", field: clientPath }),
    ]));
    expect(partiallyEnabled.execution.find(({ ruleId }) => ruleId === "API-008")?.status).toBe("completed");
    expect(partiallyEnabled.execution.find(({ ruleId }) => ruleId === "ENV-002")?.status).toBe("disabled");
    expect(partiallyEnabled.execution.find(({ ruleId }) => ruleId === "API-009")?.status).toBe("failed");

    model.applications.find(({ id }) => id === "client")!.rules = {
      "API-009": { enabled: true, exceptions: [clientPath] },
      "ENV-002": { enabled: true, exceptions: [clientPath] },
    };
    const excepted = runFixtureSystemAnalysis({ root, config: { model }, inventory, command: "check" });
    expect(excepted.errors).toEqual([]);
    expect(excepted.execution.find(({ ruleId }) => ruleId === "API-008")?.status).toBe("completed");
    expect(excepted.execution.find(({ ruleId }) => ruleId === "API-009")!.status).not.toBe("failed");
    expect(excepted.execution.find(({ ruleId }) => ruleId === "ENV-002")!.status).not.toBe("failed");
    expect(excepted.observedPaths).not.toContain(clientPath);
  });
});
