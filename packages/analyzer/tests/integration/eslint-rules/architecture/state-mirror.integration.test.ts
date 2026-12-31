/*
 * @scenario-id monoatlas-analyzer-eslint-state-mirror
 * @targets package:analyzer
 * @scenario warns only when a view unconditionally mirrors a proven subscription
 * @flow Lint state copy, draft, retained-result and direct-read fixtures.
 * @expect Only an exact copy with no other setter use is reported.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stateMirrorRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-mirror.js";

import { eslintPlugin } from "../eslint-compat.js";

let root: string;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-mirror-"));
  const store = path.join(root, "src/features/orders/application/state/store/model.ts");
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(store, "export const store = {};");
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const imports = 'import { useState, useEffect } from "react"; import { useStore } from "zustand"; import { store } from "@/features/orders/application/state/store/model.js";';
function lint(body: string, location = "ui/components/panel.tsx") {
  const code = `${imports} export function Panel() { ${body} }`;
  const filename = path.join(root, "src/features/orders", location);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, code);
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.tsx"], languageOptions: { parser: tseslint.parser },
    plugins: { local: eslintPlugin({ "state-023": stateMirrorRule }) }, rules: { "local/state-023": "warn" },
    settings: { monoatlas: { root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null },
      architecture: { version: 2, extensions: { "client-state": true }, decisions: { "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions", "state-selectors": "colocated" } }, resolverCacheKey: filename + code } },
  }], { filename });
}
const read = 'const items = useStore(store, state => state.items);';
describe("state mirror", () => {
  it("reports an exact subscription copy and accepts the direct read", () => {
    const result = lint(`${read} const [local, setLocal] = useState([]); useEffect(() => setLocal(items), [items]); return <div>{local}</div>;`);
    expect(result).toHaveLength(1);
    expect(result[0].message).toContain('subscription "items"');
    expect(lint(`${read} return <div>{items}</div>;`)).toEqual([]);
  });
  it.each([
    'useEffect(() => setLocal(items), [items]); return <Child value={local} onChange={setLocal}/>;',
    'useEffect(() => { if (items) setLocal(items); }, [items]); return <div>{local}</div>;',
    'useEffect(() => setLocal(items), [items]); local = []; return <div>{local}</div>;',
    'useEffect(() => setLocal(items), [items]); const reset = () => setLocal([]); return <button onClick={reset}>{local}</button>;',
    'useEffect(() => setLocal(items.map(x => x)), [items]); return <div>{local}</div>;',
    'useEffect(() => setTimeout(() => setLocal(items), 100), [items]); return <div>{local}</div>;',
  ])("excludes independent editing and retained or transformed results", (body) => {
    expect(lint(`${read} const [local, setLocal] = useState([]); ${body}`)).toEqual([]);
  });
  it("limits recognition to the resolved UI role", () => {
    const body = `${read} const [local, setLocal] = useState([]); useEffect(() => setLocal(items), [items]); return <div>{local}</div>;`;
    expect(lint(body, "application/service.tsx")).toEqual([]);
    expect(lint(body, "ui/components/panel.tsx")).toHaveLength(1);
  });
  it("recognizes a transparent local subscription wrapper", () => {
    const result = lint('function useItems(selector) { return useStore(store, selector); } const items = useItems(state => state.items); const [local, setLocal] = useState([]); useEffect(() => setLocal(items), [items]); return <div>{local}</div>;');
    expect(result).toHaveLength(1);
  });
  it("does not infer a subscription from an unknown hook", () => {
    expect(lint('const items = useOther(); const [local, setLocal] = useState([]); useEffect(() => setLocal(items), [items]); return <div>{local}</div>;')).toEqual([]);
  });
});
