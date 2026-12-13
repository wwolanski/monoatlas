import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { projectServerSeedDesign } from "#src/features/architecture/domain/server-seed.js";
import { createSystemSeedDesign, projectSystemSeedDesign } from "#src/features/architecture/domain/system-seed.js";
import { createServerRuntime } from "#src/features/seed/infrastructure/generation/server-runtime.js";
import { createSystemRuntime } from "#src/features/seed/infrastructure/generation/system-runtime.js";
import { createServerSeedDesign, createServerSeedProject } from "@monoatlas/analyzer/architecture";

const sourceToOutputExtension = new Map([[".ts", ".js"], [".tsx", ".js"], [".mts", ".mjs"], [".cts", ".cjs"]]);
const outputToSourceExtensions = new Map([[".js", [".ts", ".tsx"]], [".mjs", [".mts"]], [".cjs", [".cts"]]]);
const isTypeScriptSource = (filename: string) => /\.(?:ts|tsx|mts|cts)$/.test(filename) && !/\.d\.(?:ts|mts|cts)$/.test(filename);

function moduleSpecifiers(text: string, filename: string) {
  const scriptKind = filename.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, scriptKind);
  const specifiers: string[] = [];
  const addString = (node: ts.Node) => { if (ts.isStringLiteral(node)) specifiers.push(node.text); };
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) addString(node.moduleSpecifier);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) addString(node.arguments[0]);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) addString(node.argument.literal);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

function sourcePath(importer: string, specifier: string) {
  return path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
}

function emittedPath(source: string) {
  const extension = path.posix.extname(source);
  const outputExtension = sourceToOutputExtension.get(extension);
  return outputExtension ? `${source.slice(0, -extension.length)}${outputExtension}` : source;
}

function sourcePathFromEmitted(importerOutput: string, specifier: string, sourceFiles: ReadonlyMap<string, string>) {
  const emittedTarget = sourcePath(importerOutput, specifier);
  if (sourceFiles.has(emittedTarget)) return emittedTarget;
  const extension = path.posix.extname(emittedTarget);
  const sourceExtensions = outputToSourceExtensions.get(extension) ?? [];
  return sourceExtensions.map((sourceExtension) => `${emittedTarget.slice(0, -extension.length)}${sourceExtension}`)
    .find((candidate) => sourceFiles.has(candidate)) ?? emittedTarget;
}

function systemEntries(persistence: "memory" | "postgres", architecture?: ReturnType<typeof createServerArchitecture>) {
  const design = projectSystemSeedDesign(createSystemSeedDesign());
  Object.assign(design.modules.notes, { storage: persistence });
  const serverArchitecture = architecture ?? createServerArchitecture({
    units: ["notes"], portsAndAdapters: true, modules: design.modules,
  });
  return createSystemRuntime(design, serverArchitecture).entries;
}

function authoredProjects() {
  const systemDesign = projectSystemSeedDesign(createSystemSeedDesign());
  const serverDesign = projectServerSeedDesign(createServerSeedDesign({ units: ["catalog"] }));
  const customEntryArchitecture = { ...createServerArchitecture({ units: ["catalog"], entries: { public: "module-api.mts" } }) };
  customEntryArchitecture.fastify = {
    version: 1,
    registration: "autoload",
    options: serverDesign.httpOptions,
    entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
    modules: { catalog: "src/modules/catalog/module-api.mts" },
    autoloadEntries: ["src/app/plugins/health.ts", "src/modules/*/module-api.mts"],
    routes: [],
  };
  const backgroundNamesArchitecture = { ...createServerArchitecture({ units: ["catalog"] }) };
  backgroundNamesArchitecture.fastify = {
    version: 1,
    registration: "explicit",
    options: serverDesign.httpOptions,
    entry: { file: "src/app/assembly/build-app.ts", export: "InMemoryWorkerRuntime" },
    modules: { catalog: "src/modules/catalog/register-http.ts" },
    autoloadEntries: [],
    routes: [],
  };
  backgroundNamesArchitecture.schedule = {
    version: 1,
    bootstrap: { file: "src/app/bootstrap/main.ts", export: "startServer" },
    entry: { file: "src/app/assembly/schedule-jobs.ts", export: "class" },
    jobs: [{ id: "scheduled-job", handler: { module: "catalog", export: "class" }, schedule: { everyMs: 1000 } }],
  };
  backgroundNamesArchitecture.workers = {
    version: 1,
    bootstrap: { file: "src/app/bootstrap/main.ts", export: "startServer" },
    entry: { file: "src/app/assembly/start-workers.ts", export: "buildApp" },
    queues: ["messages"],
    consumers: [{ id: "message-consumer", queue: "messages", handler: { module: "catalog", export: "buildApp" } }],
    adapter: { kind: "custom", file: "src/app/assembly/custom-worker-adapter.ts", export: "InMemoryWorkerRuntime" },
    libraries: [],
  };
  const systemNamesArchitecture: ReturnType<typeof createServerArchitecture> = {
    ...backgroundNamesArchitecture,
    modules: systemDesign.modules,
    fastify: { ...backgroundNamesArchitecture.fastify, options: systemDesign.applications.api.architecture.fastify.options },
    schedule: { ...backgroundNamesArchitecture.schedule, jobs: [{
      ...backgroundNamesArchitecture.schedule.jobs[0], handler: { module: "notes", export: "class" },
    }] },
    workers: { ...backgroundNamesArchitecture.workers, consumers: [{
      ...backgroundNamesArchitecture.workers.consumers[0], handler: { module: "notes", export: "buildApp" },
    }] },
  };
  return [
    systemEntries("memory"),
    systemEntries("postgres"),
    createServerSeedProject(createServerSeedDesign({ units: ["billing"], registration: "explicit" })).entries,
    createServerSeedProject(createServerSeedDesign({ units: ["orders"], registration: "autoload", example: true })).entries,
    createServerRuntime(projectServerSeedDesign(createServerSeedDesign({ units: ["catalog"], registration: "autoload" })), customEntryArchitecture).entries,
    createServerRuntime(projectServerSeedDesign(createServerSeedDesign({ units: ["catalog"] })), backgroundNamesArchitecture).entries,
    systemEntries("memory", systemNamesArchitecture),
  ];
}

describe("generated TypeScript module references", () => {
  it("autoloads only the configured root entry in each module directory", () => {
    const design = projectServerSeedDesign(createServerSeedDesign({ units: ["catalog"], registration: "autoload" }));
    const architecture = { ...createServerArchitecture({ units: ["catalog"], entries: { public: "module-api.mts" } }) };
    architecture.fastify = {
      version: 1,
      registration: "autoload",
      options: design.httpOptions,
      entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
      modules: { catalog: "src/modules/catalog/module-api.mts" },
      autoloadEntries: ["src/app/plugins/health.ts", "src/modules/*/module-api.mts"],
      routes: [],
    };
    const entries = createServerRuntime(design, architecture).entries;
    const assembly = entries.find(({ path: file }) => file === "server/src/app/assembly/index.ts");

    expect(assembly!.content).toContain("indexPattern: /^register-http\\.(?:[cm]?[jt]s)$/");
    expect(assembly!.content).toContain("maxDepth: 1");
    expect(assembly!.content).toContain("matchFilter: (filePath) => /^\\/(?:catalog)\\/register-http\\.(?:[cm]?[jt]s)$/.test(filePath)");
    expect(assembly!.content).not.toContain("(?:catalog|orders)");
  });

  it("resolves authored source imports and their emitted module paths across generated Node suites", () => {
    for (const entries of authoredProjects()) {
      const sourceFiles = new Map(entries.filter((entry) => entry.kind === "file" && isTypeScriptSource(entry.path))
        .map((entry) => [entry.path, entry.content!]));
      expect(sourceFiles.size).toBeGreaterThan(0);

      for (const [filename, text] of sourceFiles) {
        const parsed = ts.transpileModule(text, { fileName: filename, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.Preserve } });
        expect(parsed.diagnostics?.map(({ messageText }) => messageText), filename).toEqual([]);
        for (const specifier of moduleSpecifiers(text, filename)) {
          if (!specifier.startsWith(".")) continue;
          const target = sourcePath(filename, specifier);
          const sourceTarget = sourcePathFromEmitted(emittedPath(filename), specifier, sourceFiles);
          expect(sourceFiles.has(target) || sourceFiles.has(sourceTarget) || entries.some((entry) => entry.kind === "file" && entry.path === target),
            `${filename} imports missing generated source ${specifier}`).toBe(true);
        }

        const output = ts.transpileModule(text, { fileName: filename, compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.ReactJSX,
          rewriteRelativeImportExtensions: true,
        } }).outputText;
        const outputName = emittedPath(filename);
        for (const specifier of moduleSpecifiers(output, outputName)) {
          if (!specifier.startsWith(".")) continue;
          const target = sourcePathFromEmitted(outputName, specifier, sourceFiles);
          expect(sourceFiles.has(target) || entries.some((entry) => entry.kind === "file" && entry.path === target),
            `${outputName} emits a reference to missing compiled source ${specifier}`).toBe(true);
        }
      }
    }
  });

  it("rewrites authored TypeScript paths while preserving bare imports, real JavaScript paths, and ordinary text", () => {
    const input = [
      'import { value } from "./value.ts";',
      'import "./actual.js";',
      'import "@example/contracts/v1.js";',
      'const ordinaryText = "./value.js";',
      "void value; void ordinaryText;",
    ].join("\n");
    const output = ts.transpileModule(input, { fileName: "src/main.ts", compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      rewriteRelativeImportExtensions: true,
    } }).outputText;

    expect(moduleSpecifiers(output, "src/main.js")).toEqual([
      "./value.js", "./actual.js", "@example/contracts/v1.js",
    ]);
    expect(output).toContain('const ordinaryText = "./value.js";');
  });
});
