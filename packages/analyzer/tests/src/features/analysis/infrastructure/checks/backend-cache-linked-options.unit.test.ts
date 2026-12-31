import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { observeBackendRealizationSources } from "#src/features/analysis/infrastructure/checks/backend-realization.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it("links query options through the backend argument actually passed to useQuery", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cache-options-")); roots.push(root);
  const write = (file: string, value: string) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), value); return file; };
  const api = write("api.ts", `export function createApi() { return { list: () => fetch('/orders') }; }`);
  const other = write("other.ts", `export function createOther() { return { list: () => fetch('/other') }; }`);
  const cache = write("cache.ts", `export function options(session: any) { return { queryKey: ['orders'], queryFn: () => session.list() }; }`);
  const consumer = write("consumer.ts", `import { useQuery } from '@tanstack/react-query'; import { options } from './cache.js'; import { createApi } from './api.js'; export function View() { const session = createApi(); return useQuery(options(session)); }`);
  const input = { extension: "server-cache" as const, mechanism: "tanstack-query", backendFiles: [api], definitionPaths: [cache], productionFiles: [api, other, cache, consumer] };
  expect(observeBackendRealizationSources(root, input).definitions).toMatchObject([{ site: { symbol: "options" }, consumers: [{ path: consumer }] }]);
  write("api.ts", `export function createApi() { fetch('/other'); return { list: () => localStore.all() }; }`);
  expect(observeBackendRealizationSources(root, input).definitions).toEqual([]);
  write("api.ts", `export function createApi() { return { list: () => fetch('/orders') }; }`);
  write("consumer.ts", `import { useMemo } from 'react'; import { useQuery } from '@tanstack/react-query'; import { options } from './cache.js'; import { createApi } from './api.js'; export function View() { const session = useMemo(() => createApi(), []); return useQuery(options(session)); }`);
  expect(observeBackendRealizationSources(root, input).definitions).toHaveLength(1);
  write("consumer.ts", `import { useQuery } from '@tanstack/react-query'; import { options } from './cache.js'; import { createOther } from './other.js'; export function View() { const session = createOther(); return useQuery(options(session)); }`);
  expect(observeBackendRealizationSources(root, input).definitions).toEqual([]);
  write("consumer.ts", `import { useQuery } from '@tanstack/react-query'; import { options } from './cache.js'; import { createApi } from './api.js'; export function View(createApi: any) { return useQuery(options(createApi())); }`);
  expect(observeBackendRealizationSources(root, input).definitions).toEqual([]);
  write("cache.ts", `export function options(session: any) { return { queryKey: ['orders'], queryFn: () => 'disconnected' }; }`);
  write("consumer.ts", `import { useQuery } from '@tanstack/react-query'; import { options } from './cache.js'; import { createApi } from './api.js'; export function View() { return useQuery(options(createApi())); }`);
  expect(observeBackendRealizationSources(root, input).definitions).toEqual([]);
  write("cache.ts", `export function options(session: any) { return { queryKey: ['orders'], queryFn: () => session.list() }; }`);
  write("consumer.ts", `import { options } from './cache.js'; import { createApi } from './api.js'; export function View() { return options(createApi()); }`);
  expect(observeBackendRealizationSources(root, input).definitions).toEqual([]);
});

it("requires a forwarded cache callback to be invoked by the receiving workflow", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cache-callback-")); roots.push(root);
  const write = (file: string, value: string) => { fs.writeFileSync(path.join(root, file), value); return file; };
  const api = write("api.ts", `export function read() { return fetch('/orders'); }`);
  const cache = write("cache.ts", `import { read } from './api.js'; export function options() { return { queryKey: ['orders'], queryFn: () => read() }; }`);
  const workflow = write("workflow.ts", `export function createWorkflow({ fetchManifest }: any) { return () => fetchManifest(); }`);
  const consumer = write("consumer.ts", `import { useCallback } from 'react'; import { options } from './cache.js'; import { createWorkflow } from './workflow.js'; export function compose() { const fetchManifest = useCallback(() => options(), []); return createWorkflow({ fetchManifest }); }`);
  const input = { extension: "server-cache" as const, mechanism: "tanstack-query", backendFiles: [api], definitionPaths: [cache], productionFiles: [api, cache, workflow, consumer] };
  expect(observeBackendRealizationSources(root, input).definitions).toMatchObject([{ consumers: [{ path: workflow }] }]);
  write("workflow.ts", `export function createWorkflow({ fetchManifest }: any) { return () => 1; }`);
  expect(observeBackendRealizationSources(root, input).definitions[0]?.consumers).toEqual([]);
  write("workflow.ts", `export function createWorkflow({ fetchManifest }: any) { return (fetchManifest: any) => fetchManifest(); }`);
  expect(observeBackendRealizationSources(root, input).definitions[0]?.consumers).toEqual([]);
});
