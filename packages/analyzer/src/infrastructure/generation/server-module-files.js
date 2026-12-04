export const generatedEntry = (path, content, contentKind = "base") => ({
  kind: "file",
  path,
  content,
  contentKind,
  technical: true,
  reason: { code: "server-seed", message: `Generated Node server project file ${path}.` },
});

export function serverModuleFiles(root, unit, index, { example, moduleRoot = "src/modules", compositionLayer = "composition", publicEntry = "index.ts" }) {
  const entry = `${root}/${moduleRoot}/${unit}/${publicEntry}`;
  if (example && index === 0) {
    return [generatedEntry(entry, `export { default } from "./${compositionLayer}/fastify-plugin.ts";\n`)];
  }
  return [generatedEntry(entry, `import type { FastifyInstance } from "fastify";

export default async function registerModule(_app: FastifyInstance): Promise<void> {}
`)];
}
