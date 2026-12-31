/*
 * @scenario-id monoatlas-analyzer-eslint-state-duplicate-read
 * @targets package:analyzer
 * @scenario warns on a repeating duplicate resource read
 * @flow Lint matching and different resource identity fixtures.
 * @expect Only a repeating read of the same client and resource is reported.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stateDuplicateReadRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-duplicate-read.js";

import { eslintPlugin } from "../eslint-compat.js";

let root: string;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-mirror-"));
  const store = path.join(root, "src/features/orders/application/state/store/model.ts");
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(store, "export const store = {};");
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const imports = 'import { useState, useEffect, useSyncExternalStore } from "react";';
function lint(body: string, location = "ui/components/panel.tsx") {
  const code = `${imports} export function Panel() { ${body} }`;
  const filename = path.join(root, "src/features/orders", location);
  fs.mkdirSync(path.dirname(filename), { recursive: true }); fs.writeFileSync(filename, code);
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.tsx"], languageOptions: { parser: tseslint.parser },
    plugins: { local: eslintPlugin({ "state-024": stateDuplicateReadRule }) }, rules: { "local/state-024": "warn" },
    settings: { monoatlas: { root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null },
      architecture: { version: 2, extensions: { "client-state": true }, decisions: { "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions", "state-selectors": "colocated" } }, resolverCacheKey: filename + code } },
  }], { filename });
}
const prefix = 'const client = makeClient(); const current = useSyncExternalStore(client.subscribe, () => client.anyMethod("orders", "rev1")); const [local, setLocal] = useState(null);';
const effect = 'useEffect(() => { setInterval(() => setLocal(client.anyMethod("orders", "rev1")), 1000); }, []);';
const view = 'return <div>{current}{local}</div>;';
describe("duplicate resource read", () => {
  it("reports matching client, method, key and revision with a repeating read", () => {
    const result = lint(`${prefix} ${effect} ${view}`);
    expect(result).toHaveLength(1);
    expect(result[0].message).toContain('client.anyMethod');
    expect(lint(`${prefix} return <div>{current}</div>;`)).toEqual([]);
  });
  it.each([
    effect.replace('"orders", "rev1"', '"billing", "rev1"'),
    effect.replace('"orders", "rev1"', '"orders", "rev2"'),
    effect.replace('client.anyMethod', 'other.anyMethod'),
    effect.replace('anyMethod', 'anotherMethod'),
    effect.replace('"orders", "rev1"', 'key, "rev1"'),
    'useEffect(() => { setLocal(client.anyMethod("orders", "rev1")); }, []);',
    effect + ' const edit = () => setLocal(null);',
  ])("excludes a different or unresolved resource and independent writes", (variant) => {
    expect(lint(`${prefix} const other = makeClient(); const key = "orders"; ${variant} ${view}`)).toEqual([]);
  });
  it("limits recognition to the resolved UI role", () => {
    expect(lint(`${prefix} ${effect} ${view}`, "application/service.tsx")).toEqual([]);
    expect(lint(`${prefix} ${effect} ${view}`, "ui/components/panel.tsx")).toHaveLength(1);
  });
  it("requires the subscribed current snapshot and local value to be rendered", () => {
    expect(lint(`${prefix} ${effect} return <div>{local}</div>;`)).toEqual([]);
    expect(lint(`${prefix} ${effect} return <div>{current}</div>;`)).toEqual([]);
    expect(lint(`${prefix.replace('client.subscribe', 'other.subscribe')} const other = makeClient(); ${effect} ${view}`)).toEqual([]);
  });
});
