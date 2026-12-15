/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-port-adapter-boundaries
 * @targets package:analyzer
 * @scenario blocks port-to-use-case dependencies and allows port-to-domain contracts
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: blocks port-to-use-case dependencies and allows port-to-domain contracts
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { portAdapterBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { eslintPlugin, type RawLintOptions } from "../eslint-compat.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const paths = { source: "client", features: "client/modules", packages: "packages", tests: "test" };

function file(name: string, code = "export const value = 1;\n") {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, code);
  return filename;
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ports-adapters-rules-"));
  file("client/modules/orders/application/ports/order-port.ts", "export interface OrderPort { load(): Promise<void> }\n");
  file("client/modules/orders/application/use-cases/order.ts", "export interface PlaceOrder { id: string }\n");
  file("client/modules/orders/domain/order.ts", "export interface Order { id: string }\n");
  file("client/modules/orders/infrastructure/adapters/memory.ts", "export const memory = {};\n");
  file("client/modules/orders/infrastructure/cache/client.ts", "export const client = {};\n");
});

type Control = boolean | { enabled: boolean; severity?: string; exceptions?: string[] };
type Options = RawLintOptions & { control?: { code?: string; rule?: string; value: Control } };
function lint(code: string, options: Options & { raw: true }): Linter.LintMessage[];
function lint(code: string, options?: Options): (string | null)[];
function lint(code: string, {
  location = "client/modules/orders/infrastructure/storage/client.ts",
  enabled = true,
  layout = "flat",
  profile = true,
  control,
  raw = false,
}: Options = {}) {
  const filename = file(location, code);
  const architecture = profile
    ? { version: 2, extensions: { "ports-and-adapters": enabled, "backend-integration": true, "server-cache": true },
      ...(enabled ? { decisions: { "ports-and-adapters-layout": layout } } : {}) }
    : null;
  const config: Linter.Config[] = [{
    files: ["**/*.{js,ts,tsx}"],
    languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    settings: { monoatlas: { root, alias: "~", paths, architecture,
      testing: { client: { layout: "mirrored", root: "test" }, packages: null } } },
    plugins: { local: eslintPlugin(portAdapterBoundaryRules) },
    rules: Object.fromEntries(Object.keys(portAdapterBoundaryRules).map((name) => [`local/${name}`, "error"])),
  }];
  const ruleId = Object.values(lintMessageRegistry.architecture).find((entry) => entry.executors[0]?.rule === control?.rule)?.code;
  const controlledConfig = control === undefined ? config : applyRuleControls(config,
    { [control.code ?? ruleId!]: control.value }, lintMessageRegistry, root);
  const messages = new Linter({ cwd: root }).verify(code, controlledConfig, { filename });
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return raw ? messages : messages.map(({ ruleId: id }) => id);
}

describe("ports-and-adapters dependency rules", () => {
  it("blocks port-to-use-case dependencies and allows port-to-domain contracts", () => {
    expect(lint('import type { PlaceOrder } from "../use-cases/order.js"; export interface OrderPort { load(input: PlaceOrder): void }', {
      location: "client/modules/orders/application/ports/order-port.ts",
    })).toEqual(["local/port-application-dependencies"]);
    expect(lint('import type { Order } from "../../domain/order.js"; export interface OrderPort { load(input: Order): void }', {
      location: "client/modules/orders/application/ports/order-port.ts",
    })).toEqual([]);
  });

  it("blocks technical storage dependencies on application implementation", () => {
    expect(lint('import type { PlaceOrder } from "../../application/use-cases/order.js";'))
      .toEqual(["local/technical-application-dependencies"]);
  });

  it("keeps adapter implementations private while allowing composition to import them", () => {
    expect(lint('import { memory } from "../infrastructure/adapters/memory.js";', {
      location: "client/modules/orders/ui/orders.ts",
    })).toContain("local/adapter-privacy");
    expect(lint('import { memory } from "../infrastructure/adapters/memory.js";', {
      location: "client/modules/orders/composition/create-orders.ts",
    })).not.toContain("local/adapter-privacy");
  });

  it("requires an exported adapter point to declare a resolved own port", () => {
    const missing = 'export function createAdapter() { return { load() {} }; }';
    expect(lint(missing, { location: "client/modules/orders/infrastructure/adapters/memory.ts" }))
      .toContain("local/adapter-port-declaration");
    const declared = 'import type { OrderPort } from "../../application/ports/order-port.js"; export function createAdapter(): OrderPort { return { load() {} }; }';
    expect(lint(declared, { location: "client/modules/orders/infrastructure/adapters/memory.ts" }))
      .not.toContain("local/adapter-port-declaration");

    file("client/modules/orders/application/ports/order-port.ts", `
      import type { CaptureBridge } from "@lineup/desktop-contracts";
      export type OrderPort = CaptureBridge & { load(): Promise<void> };
    `);
    const intersection = 'import type { OrderPort } from "../../application/ports/order-port.js"; export function createAdapter(): OrderPort { throw new Error(); }';
    expect(lint(intersection, { location: "client/modules/orders/infrastructure/adapters/memory.ts" }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(missing, { location: "client/modules/orders/infrastructure/adapters/memory.ts" }))
      .toContain("local/adapter-port-declaration");
  });

  it("accepts an own port with a statically resolved indexed-access operation", () => {
    file("client/modules/orders/application/ports/admin-operations.ts", `
      export interface AdminOperations { getConfig(): Promise<string> }
      export interface IndexedAdminPort { getConfig: AdminOperations["getConfig"] }
      export type LocalAdminAlias = IndexedAdminPort;
      export interface UnresolvedAdminPort { getConfig: MissingOperations["getConfig"] }
      export interface StringIndexedOperations { [name: string]: () => Promise<string> }
      export interface StringIndexedAdminPort { getConfig: StringIndexedOperations["getConfig"] }
      export interface StringIndexedData { [name: string]: { handler(): Promise<string> } }
      export interface StringIndexedDataPort { getConfig: StringIndexedData["getConfig"] }
      export interface DeferredIndexedOperations { [index: number]: () => Promise<string> }
      export interface DeferredIndexedAdminPort { getConfig: DeferredIndexedOperations["0"] }
      export interface ComputedStringOperations { ["getConfig"](): Promise<string> }
      export interface ComputedStringAdminPort { getConfig: ComputedStringOperations["getConfig"] }
      export interface NumericLiteralOperations { 0: () => Promise<string> }
      export interface NumericLiteralAdminPort { getConfig: NumericLiteralOperations["0"] }
      declare const symbolicOperation: unique symbol;
      export interface SymbolicComputedOperations { [symbolicOperation]: () => Promise<string>; getConfig: () => Promise<string> }
      export interface SymbolicComputedAdminPort { getConfig: SymbolicComputedOperations["getConfig"] }
      export interface StringDataOperations { getConfig: string }
      export interface StringDataAdminPort { getConfig: StringDataOperations["getConfig"] }
      export interface DataOnlyAdminPort { label: string }
    `);
    file("client/modules/orders/application/ports/admin-index.ts", `
      export type { LocalAdminAlias as ReexportedAdminPort } from "./admin-operations.js";
    `);
    const adaptersPath = "client/modules/orders/infrastructure/adapters/admin.ts";
    const declared = (typeName: string, importPath = "../../application/ports/admin-operations.js") =>
      `import type { ${typeName} } from "${importPath}"; export function createAdminAdapter(): ${typeName} { throw new Error(); }`;

    expect(lint(declared("IndexedAdminPort"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("LocalAdminAlias"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("ReexportedAdminPort", "../../application/ports/admin-index.js"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("UnresolvedAdminPort"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("StringIndexedAdminPort"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("StringIndexedDataPort"), { location: adaptersPath }))
      .toContain("local/adapter-port-declaration");
    expect(lint(declared("DeferredIndexedAdminPort"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("ComputedStringAdminPort"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("NumericLiteralAdminPort"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("SymbolicComputedAdminPort"), { location: adaptersPath }))
      .not.toContain("local/adapter-port-declaration");
    expect(lint(declared("StringDataAdminPort"), { location: adaptersPath }))
      .toContain("local/adapter-port-declaration");
    expect(lint(declared("DataOnlyAdminPort"), { location: adaptersPath }))
      .toContain("local/adapter-port-declaration");
  });

  it("keeps the requirements inactive when the feature extension is off", () => {
    expect(lint('import type { PlaceOrder } from "../use-cases/order.js";', {
      location: "client/modules/orders/application/ports/order-port.ts", enabled: false,
    })).toEqual([]);
  });

  it("honors independent rule controls, severity and path exceptions", () => {
    const code = 'import type { PlaceOrder } from "../use-cases/order.js";';
    const location = "client/modules/orders/application/ports/order-port.ts";
    expect(lint(code, { location })).toContain("local/port-application-dependencies");
    expect(lint(code, { location, control: { code: "BOUNDARY-040", value: { enabled: true, severity: "warning" } }, raw: true })
      .filter(({ ruleId }) => ruleId === "local/port-application-dependencies").map(({ severity }) => severity)).toEqual([1]);
    expect(lint(code, { location, control: { code: "BOUNDARY-040", value: false } }))
      .not.toContain("local/port-application-dependencies");
    expect(lint(code, { location, control: { code: "BOUNDARY-040", value: {
      enabled: true, exceptions: [location],
    } } })).not.toContain("local/port-application-dependencies");
  });

  it.each([
    {
      code: "BOUNDARY-041",
      localRule: "local/technical-application-dependencies",
      location: "client/modules/orders/infrastructure/storage/client.ts",
      source: 'import type { PlaceOrder } from "../../application/use-cases/order.js"; export type ClientContract = PlaceOrder;\n',
    },
    {
      code: "BOUNDARY-042",
      localRule: "local/adapter-privacy",
      location: "client/modules/orders/ui/orders.ts",
      source: 'import { memory } from "../infrastructure/adapters/memory.js"; export const adapter = memory;\n',
    },
    {
      code: "API-006",
      localRule: "local/adapter-port-declaration",
      location: "client/modules/orders/infrastructure/adapters/memory.ts",
      source: "export function createAdapter() { return {}; }\n",
    },
    {
      code: "STRUCTURE-009",
      localRule: "local/port-filename",
      location: "client/modules/orders/application/ports/nested/repository.types.ts",
      source: "export type Repository = () => string;\n",
    },
    {
      code: "STRUCTURE-010",
      localRule: "local/adapter-filename",
      location: "client/modules/orders/infrastructure/adapters/nested/memory.ts",
      source: "export const version = 1;\n",
    },
  ])("applies controls, severity, exceptions and activation independently for $code", ({ code, localRule, location, source }) => {
    expect(lint(source, { location })).toContain(localRule);
    expect(lint(source, { location, control: { code, value: { enabled: true, severity: "warning" } }, raw: true })
      .filter(({ ruleId }) => ruleId === localRule).map(({ severity }) => severity)).toEqual([1]);
    expect(lint(source, { location, control: { code, value: false } })).not.toContain(localRule);
    expect(lint(source, { location, control: { code, value: {
      enabled: true, exceptions: [location],
    } } })).not.toContain(localRule);
    expect(lint(source, { location, enabled: false })).not.toContain(localRule);
    expect(lint(source, { location, profile: false })).not.toContain(localRule);
  });

  it("checks names recursively in directional folders", () => {
    const source = "export type PlaceOrder = () => string;";
    expect(lint(source, { layout: "directional",
      location: "client/modules/orders/application/ports/in/nested/place-order.types.ts" }))
      .toEqual(["local/port-filename"]);
    expect(lint(source, { layout: "directional",
      location: "client/modules/orders/application/ports/in/nested/place-order-port.types.ts" }))
      .toEqual([]);
    expect(lint("export const version = 1;", { layout: "directional",
      location: "client/modules/orders/infrastructure/adapters/out/nested/memory-adapter.ts" }))
      .toEqual([]);
  });

  it("checks technical API dependencies while excluding cache and classified test access to adapters", () => {
    const badApiDependency = 'import type { PlaceOrder } from "../../application/use-cases/order.js"; export type ClientContract = PlaceOrder;';
    expect(lint(badApiDependency, { location: "client/modules/orders/infrastructure/api/client.ts" }))
      .toContain("local/technical-application-dependencies");
    expect(lint(badApiDependency, { location: "client/modules/orders/infrastructure/cache/client.ts" }))
      .not.toContain("local/technical-application-dependencies");
    expect(lint('import { memory } from "../../../client/modules/orders/infrastructure/adapters/memory.js";', {
      location: "test/modules/orders/ui/private-adapter.test.ts",
    })).not.toContain("local/adapter-privacy");
  });
});
