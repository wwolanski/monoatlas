import ts from "typescript";
import { describe, expect, it } from "vitest";

import { hasIndirectTransportEndpoint } from "#src/features/analysis/infrastructure/checks/backend-transport.js";

function recognized(text: string): boolean {
  const source = ts.createSourceFile("fixture.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return source.statements.some((statement) => ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) && hasIndirectTransportEndpoint(statement, source, new Set(["@web/shared/http/client.js", "../http/client.js"])));
}

describe("indirect transport evidence", () => {
  it("follows a shared request through a local helper and imported path", () => {
    expect(recognized(`import { httpRequest } from '@web/shared/http/client.js';
      import { ADMIN_API_PATHS } from '@app/api';
      function request(url: string, fetcher?: typeof fetch) { return fetcher ? fetcher(url) : httpRequest(url); }
      export function catalog(base: string, fetcher?: typeof fetch) { return request(\`${'${base}'}${'${ADMIN_API_PATHS.catalog}'}\`, fetcher); }`)).toBe(true);
  });
  it("follows nested helpers and local endpoint constants", () => {
    expect(recognized(`import { httpRequest } from '../http/client.js';
      const historyPath = '/api/v3/admin/media-policies';
      export function createApi() {
        function request(path: string) { return httpRequest(path); }
        function history() { return request(historyPath); }
        return { history, revoke() { return request(\`${'${historyPath}'}/revoke\`); } };
      }`)).toBe(true);
  });
  it("requires a transport value even when an injected function has the fetch signature", () => {
    expect(recognized(`export function api(fetcher: typeof fetch) { return fetcher('/api/items'); }`)).toBe(false);
    expect(recognized(`export const api = (fetcher: typeof fetch) => fetcher('/api/items');`)).toBe(false);
  });
  it.each([
    `import { httpRequest } from "@other/http/client.js"; export function api() { return httpRequest("/orders"); }`,
    `import type { httpRequest } from "../http/client.js"; export function api() { return httpRequest("/orders"); }`,
    `import { httpRequest } from '../http/client.js'; export function api() { return '/api/items'; }`,
    `import { httpRequest } from '../http/client.js'; function unused() { return httpRequest('/api/items'); } export function api() { return 1; }`,
    `import { httpRequest } from '../http/client.js'; export function api(httpRequest: (url: string) => unknown) { return httpRequest('/api/items'); }`,
    `import { httpRequest } from '../http/client.js'; function request(path: string) { return httpRequest(path); } export function api() { return request('not-an-endpoint'); }`,
    `export function api(fetcher: (url: string) => unknown) { return fetcher('/api/items'); }`,
  ])("rejects disconnected or shadowed evidence", (text) => expect(recognized(text)).toBe(false));
});
