import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, expect, it } from "vitest";
import hookPlacement from "@/infrastructure/eslint/rules/architecture/ui-hook-placement.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-ui-hook-placement-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const paths = { source: "src", features: "src/features", packages: null, tests: null };
const baseArchitecture = {
  version: 2,
  extensions: { "ui-state": false, "client-state": false, "workflow-state": false },
  decisions: { "ui-hooks": "colocated" },
};

function lint(code, location, changes = {}) {
  const architecture = {
    ...baseArchitecture,
    ...changes,
    decisions: { ...baseArchitecture.decisions, ...changes.decisions },
  };
  const filename = path.join(root, "src/features/orders", location);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, code);
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { architecture: { rules: { "ui-hook-placement": hookPlacement } } },
    rules: { "architecture/ui-hook-placement": "error" },
    settings: { repoatlas: { root, alias: "@", paths, architecture, resolverCacheKey: filename + JSON.stringify(architecture) } },
  }], { filename });
}

function messages(...args) {
  return lint(...args).map(({ ruleId, messageId }) => ruleId + ":" + messageId);
}

describe("UI hook placement", () => {
  it("keeps recognized presentation hooks beside components when selected", () => {
    expect(lint("export function useFilter() { return 1; }", "ui/components/use-filter.ts")).toEqual([]);
    expect(messages("export function useFilter() { return 1; }", "ui/hooks/use-filter.ts")).toEqual([
      "architecture/ui-hook-placement:colocated",
    ]);
    expect(messages("export default () => useMemo(() => 1, []);", "ui/hooks/use-anonymous.ts")).toEqual([
      "architecture/ui-hook-placement:colocated",
    ]);
    expect(lint("export function SearchBox() { useState(0); return null; }", "ui/components/search-box.tsx")).toEqual([]);
  });

  it("places recognized presentation hooks in ui/hooks when the directory choice is selected", () => {
    const directory = { decisions: { "ui-hooks": "directory" } };
    expect(lint("export function useFilter() { return 1; }", "ui/hooks/use-filter.ts", directory)).toEqual([]);
    expect(messages("export function useFilter() { return 1; }", "ui/components/use-filter.ts", directory)).toEqual([
      "architecture/ui-hook-placement:directory",
    ]);
    expect(messages("export const loadFilter = () => useMemo(() => 1, []);", "ui/components/filter.ts", directory)).toEqual([
      "architecture/ui-hook-placement:directory",
    ]);
    expect(lint("export function useRemoteItems() { return useQuery({ queryKey: ['items'] }); }", "ui/hooks/server/use-items.ts", directory)).toEqual([]);
    expect(lint("export function useLocalFilter() { return useMemo(() => 1, []); }", "ui/hooks/local/use-filter.ts", directory)).toEqual([]);
    expect(messages("export const hooks = { useNested() { return useState(0); } };", "ui/components/filter.ts", directory)).toEqual([
      "architecture/ui-hook-placement:directory",
    ]);
    expect(lint("export const formatFilter = (value) => String(value);", "ui/components/filter.ts", directory)).toEqual([]);
  });

  it("leaves managed state bindings/runtime and test files to their own controls", () => {
    const managed = {
      decisions: { "ui-hooks": "colocated", "ui-state-engine": "react", "ui-state-binding": "hooks", "ui-state-access": "actions" },
      extensions: { "ui-state": true },
    };
    expect(lint("export function useManagedState() { return 1; }", "ui/hooks/ui-state/use-state.ts", managed)).toEqual([]);
    expect(lint("export function useProviderHelper() { return 1; }", "ui/providers/ui-state/provider.ts", managed)).toEqual([]);
    expect(lint("export function useFilter() { return 1; }", "ui/hooks/use-filter.test.ts")).toEqual([]);
  });

  it.each(["colocated", "directory"])("enforces %s ordinary hooks while the state binding keeps the hooks parent present", (layout) => {
    const managed = { extensions: { "ui-state": true }, decisions: { "ui-hooks": layout } };
    const code = "export function useFilter() { return 1; }";
    expect(lint(code, "ui/hooks/ui-state/use-state.ts", managed)).toEqual([]);
    expect(messages(code, "ui/hooks/use-filter.ts", managed)).toEqual(
      layout === "directory" ? [] : ["architecture/ui-hook-placement:colocated"]);
    expect(messages(code, "ui/components/use-filter.ts", managed)).toEqual(
      layout === "colocated" ? [] : ["architecture/ui-hook-placement:directory"]);
  });
});
