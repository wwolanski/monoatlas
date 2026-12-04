export const generatedEntry = (path, content, contentKind = "base") => ({
  kind: "file",
  path,
  content,
  contentKind,
  technical: true,
  reason: { code: "server-seed", message: `Generated Node server project file ${path}.` },
});

export function runtimeHandlerFacadeExports(runtimeExports = { scheduled: [], worker: [] }, applicationLayer = "application") {
  const handlers = [...new Set([...(runtimeExports.scheduled ?? []), ...(runtimeExports.worker ?? [])])];
  return handlers.map((name, index) =>
    `export { runtimeHandler${index} as ${name} } from "./${applicationLayer}/runtime-handlers.ts";`);
}

export function serverModuleFiles(root, unit, index, {
  example,
  runtimeExports = { scheduled: [], worker: [] },
  runtimeProducer = false,
  httpRegistration = true,
  moduleRoot = "src/modules",
  applicationLayer = "application",
  compositionLayer = "composition",
  publicEntry = "index.ts",
}) {
  const modulePath = `${root}/${moduleRoot}/${unit}`;
  const entry = `${modulePath}/${publicEntry}`;
  const exports = [
    ...(example && index === 0 ? ['export { createExampleUseCase } from "./application/create-example.ts";'] : []),
    ...runtimeHandlerFacadeExports(runtimeExports, applicationLayer),
    ...(runtimeProducer ? ['export { publishExampleMessage } from "./application/publish-example-message.ts";'] : []),
  ];
  const entries = [generatedEntry(entry, exports.length ? `${exports.join("\n")}\n` : "export {};\n")];
  if (httpRegistration) {
    entries.push(generatedEntry(`${modulePath}/register-http.ts`,
      `export { default } from "./${compositionLayer}/fastify-plugin.ts";\n`));
    if (!(example && index === 0)) {
      entries.push(generatedEntry(`${modulePath}/${compositionLayer}/fastify-plugin.ts`,
        `import type { FastifyPluginAsync } from "fastify";\n\nexport const registerModule: FastifyPluginAsync = async () => {};\n\nexport default registerModule;\n`));
    }
  }
  return entries;
}
