export const generatedEntry = (path, content, contentKind = "base") => ({
  kind: "file",
  path,
  content,
  contentKind,
  technical: true,
  reason: { code: "server-seed", message: `Generated Node server project file ${path}.` },
});

function modulePlugin(workspaceRoot, unit, index, withExample) {
  if (withExample && index === 0) return null;
  return generatedEntry(`${workspaceRoot}/src/modules/${unit}/composition/fastify-plugin.ts`, `import type { FastifyInstance } from "fastify";

export default async function registerModule${index}(app: FastifyInstance): Promise<void> {
  void app;
}
`);
}

function moduleFacade(workspaceRoot, unit) {
  return generatedEntry(`${workspaceRoot}/src/modules/${unit}/index.ts`, `export { default } from "./composition/fastify-plugin.ts";\n`);
}

export function serverModuleFiles(root, unit, index, { example, starters }) {
  const entries = [];
  entries.push(moduleFacade(root, unit));
  const plugin = modulePlugin(root, unit, index, example);
  if (plugin) entries.push(plugin);
  if (starters) {
    for (const layer of ["domain", "application", "infrastructure", "composition", "presentation"]) {
      const title = layer[0].toUpperCase() + layer.slice(1);
      entries.push(generatedEntry(`${root}/src/modules/${unit}/${layer}/README.md`,
        `# ${unit} ${title}\n\nPlace ${layer} code owned by this module here.\n`, "starter"));
    }
  }
  return entries;
}
