/*
 * @scenario-id monoatlas-analyzer-checks-type-locality-ownership
 * @targets package:analyzer
 * @scenario accepts an exact sibling companion of a resolved .%s consumer
 * @flow Build source and test fixtures → run the repository checker → inspect its diagnostics and evidence.
 * @expect The analyzer reports the verified result: accepts an exact sibling companion of a resolved .%s consumer
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { analyzeTypeLocality } from "#src/features/repository/composition/operations/typescript-observations.js";

const roots: string[] = [];
type LocalityOptions = Omit<Parameters<typeof analyzeTypeLocality>[0], "root">;
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function project(files: Record<string, string>, options: LocalityOptions = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-type-ownership-"));
  roots.push(root);
  for (const [file, content] of Object.entries({
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "preserve" },
      include: ["src/**/*", "packages/**/*"],
    }),
    ...files,
  })) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return analyzeTypeLocality({ root, publicApiFiles: [], ...options });
}

function toastFiles(contract = `
  export type ToastVariant = "success" | "error";
  export type ToastMessage = { title: string; variant?: ToastVariant };
  export type ToastActions = { notify(message: ToastMessage): string };
`): Record<string, string> {
  return {
    "src/toast-context.types.ts": contract,
    "src/toast-context.ts": 'import type { ToastActions } from "./toast-context.types.js"; export const context = (actions: ToastActions) => actions;',
    "src/use-toast.ts": 'import type { ToastActions } from "./toast-context.types.js"; export const useToast = (actions: ToastActions) => actions;',
    "src/toast-provider.tsx": 'import type { ToastMessage, ToastVariant } from "./toast-context.types.js"; export const notify = (message: ToastMessage, variant: ToastVariant) => ({ ...message, variant });',
  };
}

describe("single-consumer type ownership", () => {
  it.each(["ts", "tsx", "mts", "cts"])("accepts an exact sibling companion of a resolved .%s consumer", (extension) => {
    expect(project({
      "src/toast-provider.types.ts": "export interface ToastEntry { id: string }",
      [`src/toast-provider.${extension}`]: 'import type { ToastEntry as Entry } from "./toast-provider.types.js"; export const render = (entry: Entry) => entry.id;',
    })).toEqual([]);
  });

  it("accepts a matching example companion without exempting arbitrary example type files", () => {
    expect(project({
      "src/toast-provider.types.example.ts": "export interface Entry { id: string }",
      "src/toast-provider.example.ts": 'import type { Entry } from "./toast-provider.types.example.js"; export const render = (entry: Entry) => entry.id;',
    })).toEqual([]);
  });

  it.each([
    ["src/shared.types.ts", "./shared.types.js"],
    ["src/other-provider.types.ts", "./other-provider.types.js"],
    ["src/types/provider.ts", "./types/provider.js"],
    ["src/elsewhere/provider.types.ts", "./elsewhere/provider.types.js"],
    ["src/toast-provider.ts", "./toast-provider.js"],
  ])("still rejects a singleton declaration outside its consumer's companion: %s", (file, specifier) => {
    expect(project({
      [file]: "export interface Entry { id: string }",
      "src/provider.tsx": `import type { Entry } from "${specifier}"; export const render = (entry: Entry) => entry.id;`,
    })).toEqual([expect.objectContaining({ code: "TYPE-004", name: "Entry", consumers: ["src/provider.tsx"] })]);
  });

  it("does not treat a second dedicated type file as a companion's implementation owner", () => {
    expect(project({
      "src/provider.types.types.ts": "export type Entry = { id: string };",
      "src/provider.types.ts": 'import type { Entry } from "./provider.types.types.js"; export type Actions = { notify(entry: Entry): void };',
    })).toEqual([
      expect.objectContaining({ code: "TYPE-003", name: "Actions" }),
      expect.objectContaining({ code: "TYPE-004", name: "Entry" }),
    ]);
  });

  it("checks each sibling declaration against its actual consumer", () => {
    expect(project({
      "src/provider.types.ts": "export type Entry = { id: string }; export type Other = { value: number }; export type Dead = { never: true };",
      "src/provider.tsx": 'import type { Entry } from "./provider.types.js"; export const render = (entry: Entry) => entry.id;',
      "src/other.ts": 'import type { Other } from "./provider.types.js"; export const other = (value: Other) => value.value;',
    }).map(({ code, name }) => [code, name])).toEqual([["TYPE-004", "Other"], ["TYPE-003", "Dead"]]);
  });

  it("uses actual consumers rather than guesses from neighboring same-stem files", () => {
    expect(project({
      "src/provider.types.ts": "export type Entry = { id: string };",
      "src/provider.ts": 'import type { Entry } from "./provider.types.js"; export const render = (entry: Entry) => entry.id;',
      "src/provider.tsx": "export const unrelated = true;",
    })).toEqual([]);
  });

  it("retains ordinary shared-type behavior when a companion acquires another consumer", () => {
    expect(project({
      "src/provider.types.ts": "export type Entry = { id: string };",
      "src/provider.ts": 'import type { Entry } from "./provider.types.js"; export const render = (entry: Entry) => entry.id;',
      "src/another.ts": 'import type { Entry } from "./provider.types.js"; export const describe = (entry: Entry) => entry.id;',
    })).toEqual([]);
  });

  it("does not justify an export or a companion through unused imports and re-exports", () => {
    expect(project({
      "src/provider.types.ts": "export type Entry = { id: string };",
      "src/provider.tsx": 'import type { Entry } from "./provider.types.js"; export const marker = true;',
      "src/index.ts": 'export type { Entry } from "./provider.types.js";',
    })).toEqual([expect.objectContaining({ code: "TYPE-003", name: "Entry" })]);
  });

  it("keeps named parts of an actually shared toast contract without Parameters aliases", () => {
    expect(project(toastFiles())).toEqual([]);
  });

  it("follows inheritance, private aliases, generics, and recursive signature members", () => {
    expect(project(toastFiles(`
      export type ToastVariant = "success" | "error";
      export interface ToastMessage { title: string; variant?: ToastVariant; next?: ToastMessage }
      type Envelope<T> = { data: T };
      interface BaseActions { notify(message: Envelope<ToastMessage>): string }
      export interface ToastActions extends BaseActions {}
    `))).toEqual([]);
  });

  it("includes earlier declarations of a merged shared interface", () => {
    expect(project(toastFiles(`
      export type ToastVariant = "success" | "error";
      export type ToastMessage = { title: string; variant?: ToastVariant };
      export interface ToastActions { notify(message: ToastMessage): string }
      export interface ToastActions { dismiss(id: string): void }
    `))).toEqual([]);
  });

  it("does not exempt unrelated or unnecessarily exported neighbors of a shared contract", () => {
    const files = toastFiles(`
      export type ToastVariant = "success" | "error";
      export type PrivateMember = { code: number };
      export type ToastMessage = { title: string; variant?: ToastVariant; internal: PrivateMember };
      export type ToastActions = { notify(message: ToastMessage): string };
      export type CacheEntry = { expires: number };
    `);
    files["src/cache.ts"] = 'import type { CacheEntry } from "./toast-context.types.js"; export const cache = (entry: CacheEntry) => entry.expires;';
    expect(project(files).map(({ code, name }) => [code, name])).toEqual([["TYPE-003", "PrivateMember"], ["TYPE-004", "CacheEntry"]]);
  });

  it("does not seed shared membership from imports, re-exports, or a self-contained cycle", () => {
    expect(project({
      "src/toast-context.types.ts": `
        export interface ToastMessage { title: string; actions?: ToastActions }
        export interface ToastActions { notify(message: ToastMessage): string }
      `,
      "src/context.ts": 'import type { ToastActions } from "./toast-context.types.js"; export const marker = true;',
      "src/hook.ts": 'export type { ToastActions } from "./toast-context.types.js";',
      "src/provider.tsx": 'import type { ToastMessage } from "./toast-context.types.js"; export const render = (entry: ToastMessage) => entry.title;',
    }).map(({ code, name }) => [code, name])).toEqual([["TYPE-004", "ToastMessage"], ["TYPE-003", "ToastActions"]]);
  });

  it("does not seed shared membership from a root with only one consumer", () => {
    const files = toastFiles();
    Reflect.deleteProperty(files, "src/use-toast.ts");
    // The matching context companion is local, but its members do not thereby become shared.
    expect(project(files).map(({ code, name }) => [code, name])).toEqual([["TYPE-004", "ToastVariant"], ["TYPE-004", "ToastMessage"]]);
  });

  it.each([
    'export type ToastActions = { notify(message: "ToastMessage"): void };',
    "export interface ToastActions { notify<ToastMessage>(message: ToastMessage): void }",
  ])("requires resolved signature membership rather than matching text (%s)", (actions) => {
    expect(project(toastFiles(`
      export type ToastVariant = "success" | "error";
      export type ToastMessage = { title: string; variant?: ToastVariant };
      ${actions}
    `)).map(({ code, name }) => [code, name])).toEqual([["TYPE-004", "ToastVariant"], ["TYPE-004", "ToastMessage"]]);
  });

  it("keeps cross-file signature members subject to ordinary locality", () => {
    expect(project({
      "src/payload.types.ts": "export type Message = { title: string };",
      "src/actions.types.ts": 'import type { Message } from "./payload.types.js"; export interface Actions { notify(message: Message): void }',
      "src/context.ts": 'import type { Actions } from "./actions.types.js"; export const context = (actions: Actions) => actions;',
      "src/hook.ts": 'import type { Actions } from "./actions.types.js"; export const hook = (actions: Actions) => actions;',
    })).toEqual([expect.objectContaining({ code: "TYPE-004", name: "Message", consumers: ["src/actions.types.ts"] })]);
  });

  it("accepts same-file signature members of an intentionally public root", () => {
    expect(project({
      "src/toast.types.ts": 'export type Message = { title: string }; export interface Actions { notify(message: Message): void }',
      "src/index.ts": 'export type { Actions } from "./toast.types.js";',
      "src/provider.tsx": 'import type { Message } from "./toast.types.js"; export const render = (message: Message) => message.title;',
    }, { publicApiFiles: ["src/index.ts"] })).toEqual([]);
  });

  it("unions shared root consumers across projects before classifying signature members", () => {
    const files = toastFiles();
    files["tsconfig.first.json"] = JSON.stringify({ compilerOptions: { moduleResolution: "Bundler", module: "ESNext", jsx: "preserve" }, files: ["src/toast-context.ts", "src/toast-provider.tsx"] });
    files["tsconfig.second.json"] = JSON.stringify({ compilerOptions: { moduleResolution: "Bundler", module: "ESNext" }, files: ["src/use-toast.ts"] });
    expect(project(files, { tsconfigPath: null, tsconfigPaths: ["tsconfig.first.json", "tsconfig.second.json"] })).toEqual([]);
  });

  it.each([
    [{ "TYPE-004": false }, []],
    [{ "TYPE-004": { exceptions: ["src/shared.types.ts"] } }, []],
    [{ "TYPE-004": { severity: "warning" } }, [expect.objectContaining({ code: "TYPE-004", severity: "warning" })]],
  ])("preserves independent controls for TYPE-004 (%j)", (ruleControls, expected) => {
    expect(project({
      "src/shared.types.ts": "export type Entry = { id: string };",
      "src/provider.tsx": 'import type { Entry } from "./shared.types.js"; export const render = (entry: Entry) => entry.id;',
    }, { ruleControls })).toEqual(expected);
  });

  it("keeps placement and unnecessary-export obligations active when TYPE-004 is disabled", () => {
    expect(project({
      "src/value.ts": "export type Shared = { id: string }; export type Dead = { never: true };",
      "src/one.ts": 'import type { Shared } from "./value.js"; export const one = (value: Shared) => value.id;',
      "src/two.ts": 'import type { Shared } from "./value.js"; export const two = (value: Shared) => value.id;',
    }, { ruleControls: { "TYPE-004": false } }).map(({ code, name }) => [code, name])).toEqual([["TYPE-001", "Shared"], ["TYPE-003", "Dead"]]);
  });

  it.each([false, true])("keeps a named optional parameter type local unless its name has consumers (exported: %s)", (exported) => {
    expect(project({
      "src/api.ts": `
        ${exported ? "export " : ""}type OptionalApiOptions = { mode: "fast" | "safe" };
        export function ping(options?: OptionalApiOptions) { return options?.mode ?? "fast"; }
      `,
      "src/one.ts": 'import { ping } from "./api.js"; ping();',
      "src/two.ts": 'import { ping } from "./api.js"; ping();',
    }).map(({ code, name }) => [code, name])).toEqual(exported ? [["TYPE-003", "OptionalApiOptions"]] : []);
  });
});
