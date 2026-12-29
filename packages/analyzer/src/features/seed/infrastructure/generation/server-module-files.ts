import type { ArchitectureContentKind } from "#src/features/architecture/index.js";
import type { RuntimeExports } from "#src/features/seed/domain/generation/generation-model.types.js";
export const generatedEntry = (path: string, content: string, contentKind: ArchitectureContentKind = "base"): { kind: "file"; path: string; content: string; contentKind: ArchitectureContentKind; technical: true; reason: { code: string; message: string; }; } => ({
  kind: "file" as const,
  path,
  content,
  contentKind,
  technical: true as const,
  reason: { code: "server-seed", message: `Generated Node server project file ${path}.` },
});

export function runtimeHandlerFacadeExports(runtimeExports: RuntimeExports = { scheduled: [], worker: [] }, applicationLayer = "application"): string[] {
  const handlers = [...new Set([...(runtimeExports.scheduled ?? []), ...(runtimeExports.worker ?? [])])];
  return handlers.map((name, index) =>
    `export { runtimeHandler${index} as ${name} } from "./${applicationLayer}/runtime-handlers.ts";`);
}

export function serverModuleFiles(root: string, unit: string, index: number, {
  example,
  runtimeExports = { scheduled: [], worker: [] },
  runtimeProducer = false,
  httpRegistration = true,
  moduleRoot = "src/modules",
  applicationLayer = "application",
  compositionLayer = "composition",
  publicEntry = "index.ts",
}: { example: boolean; runtimeExports?: RuntimeExports; runtimeProducer?: boolean; httpRegistration?: boolean; moduleRoot?: string; applicationLayer?: string; compositionLayer?: string; publicEntry?: string }): { kind: "file"; path: string; content: string; contentKind: ArchitectureContentKind; technical: true; reason: { code: string; message: string; }; }[] {
  const modulePath = `${root ? `${root}/` : ""}${moduleRoot}/${unit}`;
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
