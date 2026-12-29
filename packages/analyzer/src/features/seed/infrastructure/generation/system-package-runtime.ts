import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/features/architecture/primitives.js";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const file = (path: string, content: string) => ({ kind: "file", path, content });

const noteResponseSchema = {
  type: "object", additionalProperties: false, required: ["id", "title", "createdAt", "tag"],
  properties: { id: { type: "string", minLength: 1 }, title: { type: "string" }, createdAt: { type: "string", format: "date-time" },
    tag: { anyOf: [{ type: "string" }, { type: "null" }] } },
};
export const systemSchemas = {
  createNoteBodySchema: { type: "object", additionalProperties: false, required: ["title"],
    properties: { title: { type: "string", minLength: 1, maxLength: 200 }, tag: { anyOf: [{ type: "string", maxLength: 40 }, { type: "null" }] } } },
  noteResponseSchema,
  notesResponseSchema: { type: "array", items: noteResponseSchema },
  errorSchema: { type: "object", additionalProperties: false, required: ["code", "message"],
    properties: { code: { type: "string" }, message: { type: "string" } } },
};
export const systemContractSource = `${Object.entries(systemSchemas).map(([name, schema]) => `export const ${name} = ${JSON.stringify(schema, null, 2)} as const;`).join("\n")}
export type { CreateNoteBody, NoteDto, NotesResponse, ErrorDto } from "./v1.types.js";
`;

const systemContractTypes = `import type { createNoteBodySchema, noteResponseSchema, notesResponseSchema, errorSchema } from "./v1.js";
import type { FromSchema } from "json-schema-to-ts";

export type CreateNoteBody = FromSchema<typeof createNoteBodySchema>;
export type NoteDto = FromSchema<typeof noteResponseSchema>;
export type NotesResponse = FromSchema<typeof notesResponseSchema>;
export type ErrorDto = FromSchema<typeof errorSchema>;
`;

export function createSystemPackageRuntime(): { kind: string; path: string; content: string; }[] {
  const tsconfig = { compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true,
    declaration: true, rootDir: "src", outDir: "dist", composite: true, skipLibCheck: true,
    allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true }, include: ["src/**/*.ts"] };
  const entries = [];
  for (const [id, exports, dependencies] of [
    ["contracts", { "./v1": { types: "./dist/v1.d.ts", import: "./dist/v1.js" } }, { "json-schema-to-ts": "3.1.1" }],
    ["core", { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } }, {}],
  ] as const) {
    const root = `packages/${id}`;
    entries.push(file(`${root}/package.json`, json({ name: `@example/${id}`, version: "1.0.0", private: true, type: "module", exports,
      scripts: { test: 'node --test "tests/src/**/*.unit.test.ts"', build: "tsc -b", dev: "tsc -b --watch --preserveWatchOutput",
        typecheck: "tsc -b && tsc --noEmit -p tsconfig.tests.json" },
      dependencies, devDependencies: { [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER } })), file(`${root}/tsconfig.json`, json(tsconfig)),
    file(`${root}/tsconfig.tests.json`, json({ extends: "./tsconfig.json",
      compilerOptions: { types: ["node"], noEmit: true, rootDir: ".", composite: false, declaration: false },
      include: ["src/**/*.ts", "tests/**/*.ts"], exclude: ["dist", "node_modules"] })));
  }
  entries.push(file("packages/contracts/src/v1.ts", systemContractSource),
    file("packages/contracts/src/v1.types.ts", systemContractTypes),
    file("packages/core/src/index.ts", `/** Shared pure rule; no application orchestration or transport dependencies. */
export function normalizeTitle(title: string): string { return title.trim(); }
`),
    file("packages/contracts/tests/src/v1.unit.test.ts", `import assert from "node:assert/strict";
import test from "node:test";

import { createNoteBodySchema, errorSchema, noteResponseSchema } from "@example/contracts/v1";

void test("publishes strict note request and response schemas", () => {
  assert.deepEqual(createNoteBodySchema.required, ["title"]);
  assert.equal(createNoteBodySchema.additionalProperties, false);
  assert.equal(createNoteBodySchema.properties.title.minLength, 1);
  assert.equal(createNoteBodySchema.properties.title.maxLength, 200);
  assert.equal(createNoteBodySchema.properties.tag.anyOf[1].type, "null");
  assert.deepEqual(noteResponseSchema.required, ["id", "title", "createdAt", "tag"]);
  assert.equal(errorSchema.additionalProperties, false);
});
`),
    file("packages/core/tests/src/index.unit.test.ts", `import assert from "node:assert/strict";
import test from "node:test";

import { normalizeTitle } from "@example/core";

void test("trims surrounding title whitespace and preserves interior text", () => {
  assert.equal(normalizeTitle("  Oak  House  "), "Oak  House");
});

void test("leaves whitespace-only titles empty for the caller to validate", () => {
  assert.equal(normalizeTitle(" \t "), "");
});
`));
  return entries;
}
