/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-explicit-port-dependencies
 * @targets package:analyzer
 * @scenario allows an adapter dependency on its declared application ports
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: allows an adapter dependency on its declared application ports
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { explicitPortDependencyRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/explicit-port-dependencies.js";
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
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ports-and-adapters-"));
  file("client/modules/orders/application/ports/order-port.ts", "export interface OrderPort { load(): Promise<void> }\n");
  file("client/modules/orders/application/use-cases/order.ts");
  file("client/modules/billing/application/use-cases/invoice.ts");
});

type Control = boolean | { enabled: boolean; severity?: string; exceptions?: string[] };
type Options = RawLintOptions & { control?: Control };
function lint(code: string, options: Options & { raw: true }): Linter.LintMessage[];
function lint(code: string, options?: Options): (string | null)[];
function lint(code: string, { enabled = true, profile = true, location = "client/modules/orders/infrastructure/storage/client.ts", control, raw = false }: Options = {}) {
  const filename = file(location, code);
  const architecture = profile
    ? { version: 2, extensions: { "ports-and-adapters": enabled, "backend-integration": false } }
    : null;
  const config: Linter.Config[] = [{
    files: ["**/*.{js,ts,tsx}"],
    languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    settings: { monoatlas: { root, alias: "~", paths, architecture,
      testing: { client: { layout: "mirrored", root: "test" }, packages: null } } },
    plugins: { local: eslintPlugin(explicitPortDependencyRules) },
    rules: { "local/explicit-port-dependencies": "error" },
  }];
  const controlledConfig = control === undefined ? config : applyRuleControls(config,
    { "BOUNDARY-039": control }, lintMessageRegistry, root);
  const messages = new Linter({ cwd: root }).verify(code, controlledConfig, { filename });
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return raw ? messages : messages.map(({ ruleId }) => ruleId);
}

describe("BOUNDARY-039 explicit port dependency checker", () => {
  it("allows an adapter dependency on its declared application ports", () => {
    expect(lint('import type { OrderPort } from "~/modules/orders/application/ports/order-port.js";'))
      .toEqual([]);
  });

  it.each([
    'import type { Order } from "../../application/use-cases/order.js";',
    'import type { Order } from "~/modules/orders/application/use-cases/order.js";',
    'export { value } from "~/modules/orders/application/use-cases/order.js";',
    'const order = import("~/modules/orders/application/use-cases/order.js");',
    'const order = require("~/modules/orders/application/use-cases/order.js");',
    'type Order = import("~/modules/orders/application/use-cases/order.js").Order;',
  ])("blocks a static dependency into another application location: %s", (code) => {
    expect(lint(code)).toEqual(["local/explicit-port-dependencies"]);
  });

  it("does not infer a destination from a nonliteral dynamic import", () => {
    expect(lint('const order = import(`~/modules/orders/application/use-cases/order.js`);'))
      .toEqual([]);
  });

  it("ignores a locally shadowed require while checking the unshadowed form", () => {
    expect(lint('function load(require) { return require("~/modules/orders/application/use-cases/order.js"); }'))
      .toEqual([]);
    expect(lint('const order = require("~/modules/orders/application/use-cases/order.js");'))
      .toEqual(["local/explicit-port-dependencies"]);
  });

  it("honors repository rule controls, severity and path exceptions", () => {
    const badImport = 'import type { Order } from "~/modules/orders/application/use-cases/order.js";';
    expect(lint(badImport).length).toBe(1);
    expect(lint(badImport, { control: { enabled: true, severity: "warning" }, raw: true })
      .map(({ severity }) => severity)).toEqual([1]);
    expect(lint(badImport, { control: false })).toEqual([]);
    expect(lint(badImport, { control: {
      enabled: true, exceptions: ["client/modules/orders/infrastructure/storage/client.ts"],
    } })).toEqual([]);
  });

  it("keeps the lightweight injected-operation form available when explicit ports are off", () => {
    expect(lint('import type { Order } from "~/modules/orders/application/use-cases/order.js";', { enabled: false }))
      .toEqual([]);
  });

  it("does not activate without a feature-layered profile", () => {
    expect(lint('import type { Order } from "~/modules/orders/application/use-cases/order.js";', { profile: false }))
      .toEqual([]);
  });

  it("does not require port or adapter code when an enabled feature has no such dependency", () => {
    expect(lint("export const adapter = {};", { location: "client/modules/orders/infrastructure/storage/empty.ts" }))
      .toEqual([]);
  });

  it("leaves dependencies into another feature's application to existing cross-feature policies", () => {
    expect(lint('import type { Invoice } from "~/modules/billing/application/use-cases/invoice.js";'))
      .toEqual([]);
  });
});
