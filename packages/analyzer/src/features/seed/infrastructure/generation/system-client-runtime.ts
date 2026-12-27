import { seedRuntimeCatalog } from "#src/features/architecture/catalogs.js";
import type { ExplicitArchitecture } from "#src/features/architecture/index.js";
import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/features/architecture/primitives.js";
import type { SystemDesign } from "#src/features/seed/domain/generation/generation-model.types.js";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const file = (path: string, content: string) => ({ kind: "file", path, content });

export function createSystemClientRuntime(design: SystemDesign, architecture: ExplicitArchitecture): { kind: string; path: string; content: string; }[] {
  const transportMode = design.applications.client.transport.mode;
  const authentication = Boolean(design.applications.api.architecture.fastify.options.jwt);
  const featureArchitecture = architecture.features.notes;
  const dedicated = featureArchitecture.extensions["ports-and-adapters"];
  const directional = dedicated && featureArchitecture.decisions?.["ports-and-adapters-layout"] === "directional";
  const port = dedicated ? "ports" : "use-cases";
  const adapter = dedicated ? `adapters${directional ? "/out" : ""}` : "api";
  const portTypeFilename = dedicated ? "notes-api-port.types.ts" : "notes-api.types.ts";
  const adapterFilename = dedicated ? "notes-http-adapter.ts" : "notes-http.ts";
  const adapterTestFilename = dedicated ? "notes-http-adapter.unit.test.ts" : "notes-http.unit.test.ts";
  const portDirectory = directional ? "ports/out" : port;
  const adapterApiImport = directional ? "../../api" : dedicated ? "../api" : ".";
  const portTypeImport = directional ? `../../../application/ports/out/${portTypeFilename}`
    : `../../application/${port}/${portTypeFilename}`;
  const sharedHttp = architecture.decisions["http-client"] === "shared";
  const httpPath = sharedHttp ? "shared/http" : "features/notes/infrastructure/http";
  const httpImport = sharedHttp ? "../../../../shared/http/client.ts" : "../http/client.ts";
  return [
    file("apps/client/package.json", json({ name: "@example/client", version: "1.0.0", private: true, type: "module",
      scripts: { test: 'node --test "tests/src/**/*.unit.test.ts"', build: "tsc --noEmit && vite build", dev: "vite --host 127.0.0.1", typecheck: "tsc --noEmit" },
      dependencies: { "@example/contracts": "1.0.0", "@example/core": "1.0.0", react: "19.3.1", "react-dom": "19.3.1" },
      devDependencies: { "@types/node": "24.19.2", "@types/react": "19.3.0", "@types/react-dom": "19.3.0", [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER,
        vite: seedRuntimeCatalog["react-vite"].devDependencies.vite } })),
    file("apps/client/tsconfig.json", json({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler",
      jsx: "react-jsx", strict: true, noEmit: true, lib: ["ES2022", "DOM", "DOM.Iterable"], types: ["vite/client", "node"],
      skipLibCheck: true, allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true },
    include: ["src/**/*.ts", "src/**/*.tsx", "tests/src/**/*.unit.test.ts", "vite.config.ts"] })),
    file("apps/client/vite.config.ts", `import { defineConfig } from "vite";
export default defineConfig({
  optimizeDeps: { exclude: ["@example/contracts", "@example/core"] },
  server: { port: Number(process.env.CLIENT_PORT ?? 5173), strictPort: true,${transportMode === "proxy" ? '\n    proxy: { "/api": { target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000", changeOrigin: true } },' : ""}
  },
});
`),
    file("apps/client/.env.example", `VITE_API_URL=${transportMode === "cors" ? "http://127.0.0.1:3000" : ""}\n`),
    file("apps/client/index.html", '<!doctype html>\n<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Notes</title></head><body><div id="root"></div><script type="module" src="/src/app/main.tsx"></script></body></html>\n'),
    file("apps/client/src/app/main.tsx", `import { createRoot } from "react-dom/client";
import { Notes } from "../features/notes/index.ts";
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(<Notes />);
`),
    file(`apps/client/tests/src/features/notes/infrastructure/${adapter}/${adapterTestFilename}`, `import assert from "node:assert/strict";
import test from "node:test";

import { createNotesHttp } from "../../../../../../src/features/notes/infrastructure/${adapter}/${adapterFilename}";

test("sends authenticated note creation through the API contract", async () => {
  const previousFetch = globalThis.fetch;
  const note = { id: "note-1", title: "Oak House", createdAt: "2026-01-01T00:00:00.000Z", tag: "demo" };
  let requestedUrl = "";
  let requestInit: RequestInit | undefined;
  globalThis.fetch = async (input, init) => {
    requestedUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify(note), { status: 201, headers: { "content-type": "application/json" } });
  };
  try {
    const api = createNotesHttp("https://notes.example", "signed-token");
    assert.deepEqual(await api.create({ title: "Oak House", tag: "demo" }, "request-key"), note);
    assert.equal(requestedUrl, "https://notes.example/api/v1/notes");
    assert.equal(requestInit?.method, "POST");
    assert.equal(requestInit?.credentials, "omit");
    assert.deepEqual(new Headers(requestInit?.headers), new Headers({
      authorization: "Bearer signed-token",
      "content-type": "application/json",
      "idempotency-key": "request-key",
    }));
    assert.equal(requestInit?.body, JSON.stringify({ title: "Oak House", tag: "demo" }));
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("rejects failed API responses without manufacturing a note", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ code: "INVALID_REQUEST" }), { status: 400 });
  try {
    const api = createNotesHttp("https://notes.example");
    await assert.rejects(api.list(), /Request failed \\(400\\)/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
`),
    file("apps/client/src/shared/README.md", "# Shared technical code\n\nKeep feature behavior in its owning feature.\n"),
    file("apps/client/src/features/notes/index.ts", 'export { Notes } from "./composition/notes.tsx";\n'),
    file(`apps/client/src/features/notes/application/${portDirectory}/${portTypeFilename}`, `import type { CreateNoteBody, NoteDto, NotesResponse } from "@example/contracts/v1";
export interface NotesApi {
  list(signal?: AbortSignal): Promise<NotesResponse>;
  create(input: CreateNoteBody, key: string, signal?: AbortSignal): Promise<NoteDto>;
}
`),
    file("apps/client/src/features/notes/infrastructure/api/notes-request.ts", `import type { CreateNoteBody } from "@example/contracts/v1";
import { requestJson } from "${httpImport}";
export function requestNote<T>(baseUrl: string, token: string, method: string, body?: CreateNoteBody, key?: string, signal?: AbortSignal): Promise<T> {
  return requestJson<T>(baseUrl + "/api/v1/notes", { method, credentials: "omit", signal,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: "Bearer " + token } : {}),
      ...(key ? { "idempotency-key": key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
`),
    file(`apps/client/src/features/notes/infrastructure/${adapter}/${adapterFilename}`, `import type { NoteDto, NotesResponse } from "@example/contracts/v1";
import { requestNote } from "${adapterApiImport}/notes-request.ts";
import type { NotesApi } from "${portTypeImport}";
export function createNotesHttp(baseUrl: string, token = ""): NotesApi {
  return {
    list: (signal) => requestNote<NotesResponse>(baseUrl, token, "GET", undefined, undefined, signal),
    create: (body, key, signal) => requestNote<NoteDto>(baseUrl, token, "POST", body, key, signal),
  };
}
`),
    file(`apps/client/src/${httpPath}/client.ts`, `export async function requestJson<T>(url: string, options: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error("Request failed (" + response.status + ")");
  return await response.json() as T;
}
`),
    file("apps/client/src/features/notes/composition/notes-api.ts", `import { createNotesHttp } from "../infrastructure/${adapter}/${adapterFilename}";
import type { NotesApi } from "../application/${portDirectory}/${portTypeFilename}";
export function notesApi(token = ""): NotesApi { return createNotesHttp(import.meta.env.VITE_API_URL ?? "", token); }
`),
    file("apps/client/src/features/notes/composition/notes.tsx", `import { NotesView } from "../ui/components/notes.tsx";
import { notesApi } from "./notes-api.ts";
export function Notes() { return <NotesView createApi={notesApi} />; }
`),
    file("apps/client/src/features/notes/ui/components/notes.tsx", `import { useEffect, useRef, useState } from "react";
import type { NoteDto } from "@example/contracts/v1";
import { normalizeTitle } from "@example/core";
import type { NotesApi } from "../../application/${portDirectory}/${portTypeFilename}";
export function NotesView({ createApi }: { createApi: (token: string) => NotesApi }) {
  const [notes, setNotes] = useState<NoteDto[]>([]);
  const [title, setTitle] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const context = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    context.current = controller;
    setNotes([]); setError("");
    createApi(token).list(controller.signal).then((result) => {
      if (controller.signal.aborted || context.current !== controller) return;
      setNotes((previous) => {
        if (controller.signal.aborted || context.current !== controller) return previous;
        const merged = new Map(result.map((note) => [note.id, note]));
        for (const note of previous) merged.set(note.id, note);
        return [...merged.values()];
      });
      setError("");
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted && context.current === controller) setError(reason instanceof Error ? reason.message : "Request failed");
    });
    return () => { controller.abort(); if (context.current === controller) context.current = null; };
  }, [token, createApi]);
  function changeToken(value: string) {
    if (value === token) return;
    context.current?.abort(); setNotes([]); setError(""); setToken(value);
  }
  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const controller = context.current;
    if (!controller || controller.signal.aborted) return;
    try { const created = await createApi(token).create({ title: normalizeTitle(title) }, crypto.randomUUID(), controller.signal);
      if (controller.signal.aborted || context.current !== controller) return;
      setNotes((previous) => controller.signal.aborted || context.current !== controller ? previous : [...previous.filter((note) => note.id !== created.id), created]); setTitle("");
    } catch (reason) {
      if (!controller.signal.aborted && context.current === controller) setError(reason instanceof Error ? reason.message : "Request failed");
    }
  }
  return <main><h1>Notes</h1>${authentication ? '<label>Access token<input value={token} onChange={(event) => changeToken(event.target.value)} /></label>' : ""}
    <form onSubmit={(event) => { void add(event); }}><label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} required /></label><button>Add note</button></form>
    {error && <p role="alert">{error}</p>}<ul>{notes.map((note) => <li key={note.id}>{note.title}</li>)}</ul>
  </main>;
}
`),
  ];
}
