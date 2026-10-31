const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const file = (path, content) => ({ kind: "file", path, content });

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
export const systemContractSource = `import type { FromSchema } from "json-schema-to-ts";

${Object.entries(systemSchemas).map(([name, schema]) => `export const ${name} = ${JSON.stringify(schema, null, 2)} as const;`).join("\n")}
export type CreateNoteBody = FromSchema<typeof createNoteBodySchema>;
export type NoteDto = FromSchema<typeof noteResponseSchema>;
export type NotesResponse = FromSchema<typeof notesResponseSchema>;
export type ErrorDto = FromSchema<typeof errorSchema>;
`;

export function createSystemPackageRuntime() {
  const tsconfig = { compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true,
    declaration: true, rootDir: "src", outDir: "dist", composite: true, skipLibCheck: true }, include: ["src/**/*.ts"] };
  const entries = [];
  for (const [id, exports, dependencies] of [
    ["contracts", { "./v1": { types: "./dist/v1.d.ts", import: "./dist/v1.js" } }, { "json-schema-to-ts": "3.1.1" }],
    ["core", { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } }, {}],
  ]) {
    const root = `packages/${id}`;
    entries.push(file(`${root}/package.json`, json({ name: `@example/${id}`, version: "1.0.0", private: true, type: "module", exports,
      scripts: { build: "tsc -b", dev: "tsc -b --watch --preserveWatchOutput", typecheck: "tsc -b" },
      dependencies, devDependencies: { typescript: "5.9.3" } })), file(`${root}/tsconfig.json`, json(tsconfig)));
  }
  entries.push(file("packages/contracts/src/v1.ts", systemContractSource),
    file("packages/core/src/index.ts", `/** Shared pure rule; no application orchestration or transport dependencies. */
export function normalizeTitle(title: string): string { return title.trim(); }
`));
  return entries;
}
