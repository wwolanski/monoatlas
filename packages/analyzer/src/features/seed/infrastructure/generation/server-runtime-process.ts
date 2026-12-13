import type { ServerArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/index.js";
import { relativeSeedPath } from "#src/features/seed/infrastructure/generation/relative-seed-path.js";

export function backgroundProcessFiles(architecture: ServerArchitectureConfig): string[] {
  return [...new Set([architecture.schedule?.bootstrap.file, architecture.workers?.bootstrap.file].filter((file): file is string => !!file))];
}

export function backgroundProcessScripts(architecture: ServerArchitectureConfig, mainFile: string): Record<string, string> {
  const scripts: Record<string, string> = {};
  for (const [kind, mechanism] of [["schedule", architecture.schedule], ["workers", architecture.workers]] as const) {
    const file = mechanism?.bootstrap.file;
    if (file && file !== mainFile) scripts[`start:${kind}`] = `node --env-file-if-exists=.env dist/${file.replace(/\.([cm]?)ts$/, ".$1js")}`;
  }
  return scripts;
}

export function backgroundModuleExports(architecture: ServerArchitectureConfig, module: string): { scheduled: string[]; worker: string[]; } {
  const names = (registrations: readonly { handler: { module: string; export: string } }[] | undefined) => registrations?.filter(({ handler }) => handler.module === module).map(({ handler }) => handler.export) ?? [];
  return { scheduled: names(architecture.schedule?.jobs), worker: names(architecture.workers?.consumers) };
}

function importPath(from: string, file: string) {
  return JSON.stringify(relativeSeedPath(from, file));
}

/** Template parts shared by standalone and system server process entries. */
export function backgroundStartup(
  architecture: ServerArchitectureConfig, file: string, mainExport: string | null = null,
): { imports: string[]; startup: string[]; definitions: string[]; hasTopLevel: boolean; topLevel: string[]; startupCalls: string[]; } {
  const imports = [];
  const groups = new Map<string | null, string[]>();
  const add = (configuration: ServerWorkersConfig | ServerScheduleConfig, lines: readonly string[]) => {
    const key = configuration.bootstrap.export;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(...lines);
  };
  if (architecture.schedule?.bootstrap.file === file) {
    const { entry } = architecture.schedule;
    imports.push(`import { ${entry.export} as registerScheduledJobs } from ${importPath(file, entry.file)};`,
      `import { InMemoryScheduler } from ${importPath(file, "src/app/infrastructure/in-memory-scheduler.ts")};`);
    add(architecture.schedule, ["const scheduler = new InMemoryScheduler();", "resources.push(scheduler);", "await registerScheduledJobs(scheduler);"]);
  }
  if (architecture.workers?.bootstrap.file === file) {
    const { adapter, entry } = architecture.workers;
    const typeAnnotation = /\.[cm]?ts$/.test(file) ? ": WorkerRuntime" : "";
    imports.push(`import { ${entry.export} as registerWorkers } from ${importPath(file, entry.file)};`,
      adapter.kind === "custom" ? `import { ${adapter.export} as createWorkerAdapter } from ${importPath(file, adapter.file)};`
        : `import { InMemoryWorkerRuntime } from ${importPath(file, "src/app/infrastructure/in-memory-worker-runtime.ts")};`);
    if (typeAnnotation) imports.push(`import type { WorkerRuntime } from ${importPath(file, `${architecture.directories.shared}/server-runtime.types.ts`)};`);
    add(architecture.workers, [`const workers${typeAnnotation} = ${adapter.kind === "custom" ? "await createWorkerAdapter()" : "new InMemoryWorkerRuntime()"};`,
      "resources.push(workers);", "await registerWorkers(workers);"]);
  }
  const startup = mainExport ? groups.get(mainExport) ?? [] : [];
  if (mainExport) groups.delete(mainExport);
  const additional = [...groups].map(([name, statements], index) => {
    const localName = `startBackgroundProcess${index}`;
    return { name, localName, body: renderProcessFunction(localName, statements, file),
      export: name ? `export { ${localName} as ${name} };` : "" };
  });
  const topLevel = additional.find(({ name }) => name === null);
  return { imports, startup, definitions: additional.flatMap((entry) => [entry.body, ...(entry.export ? [entry.export] : [])]),
    hasTopLevel: Boolean(topLevel),
    topLevel: topLevel ? [`const topLevelBackground = await ${topLevel.localName}();`,
      "export const closeTopLevelBackground = topLevelBackground.close;"] : [],
    startupCalls: additional.filter(({ name }) => name !== null).map(({ localName }) => `${localName}()`) };
}

function renderProcessFunction(name: string, statements: readonly string[], file: string) {
  const types = /\.[cm]?ts$/.test(file);
  return `async function ${name}() {
  const resources${types ? ": Array<{ close(): Promise<void> }>" : ""} = [];
  const closeResources = async () => {
    const results = await Promise.allSettled(resources.map((resource) => resource.close()));
    const failures = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
    if (failures.length) throw new AggregateError(failures, "Background shutdown failed.");
  };
  try {
${statements.map((line) => `    ${line}`).join("\n")}
  } catch (error) {
    await closeResources().catch((cleanupError) => { throw new AggregateError([error, cleanupError], "Background startup and cleanup failed."); });
    throw error;
  }
  let closing${types ? ": Promise<void> | undefined" : ""};
  const removeSignalHandlers = () => {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  };
  const close = () => {
    closing ??= closeResources().finally(removeSignalHandlers);
    return closing;
  };
  const onSignal = () => {
    void close().catch((error) => {
      console.error("Background shutdown failed.", error);
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  return { close };
}`;
}

export function backgroundLauncher(calls: readonly string[], file: string, hasTopLevel = false): string[] {
  const typeAnnotation = /\.[cm]?ts$/.test(file) ? ": Array<{ close(): Promise<void> }>" : "";
  return [
    `const started${typeAnnotation} = [${hasTopLevel ? "{ close: closeTopLevelBackground }" : ""}];`,
    "try {",
    ...calls.map((call) => `  started.push(await ${call});`),
    "} catch (error) {",
    "  await Promise.allSettled(started.map((entry) => entry.close()));",
    "  throw error;",
    "}",
  ];
}

export function renderBackgroundProcess(architecture: ServerArchitectureConfig, file: string): string {
  const { imports, definitions, topLevel, startupCalls, hasTopLevel } = backgroundStartup(architecture, file);
  const launcher = startupCalls.length ? [
    "const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;",
    "if (isMain) {", ...backgroundLauncher(startupCalls, file, hasTopLevel).map((line) => `  ${line}`), "}",
  ] : [];
  return [
    ...(startupCalls.length ? ['import { pathToFileURL } from "node:url";'] : []),
    ...imports, "", ...definitions, "", ...topLevel, ...launcher, "",
  ].join("\n");
}
