import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createServerRuntime } from "#src/infrastructure/generation/server-runtime.js";
import { createSystemRuntime } from "#src/infrastructure/generation/system-runtime.js";
import { createServerSeedDesign, createServerSeedProject } from "@repoatlas/analyzer/architecture";

const sourceToOutputExtension = new Map([[".ts", ".js"], [".tsx", ".js"], [".mts", ".mjs"], [".cts", ".cjs"]]);
const outputToSourceExtensions = new Map([[".js", [".ts", ".tsx"]], [".mjs", [".mts"]], [".cjs", [".cts"]]]);
const isTypeScriptSource = (filename) => /\.(?:ts|tsx|mts|cts)$/.test(filename) && !/\.d\.(?:ts|mts|cts)$/.test(filename);

function moduleSpecifiers(text, filename) {
  const scriptKind = filename.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, scriptKind);
  const specifiers = [];
  const addString = (node) => { if (ts.isStringLiteral(node)) specifiers.push(node.text); };
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) addString(node.moduleSpecifier);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) addString(node.arguments[0]);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) addString(node.argument.literal);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

function sourcePath(importer, specifier) {
  return path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
}

function emittedPath(source) {
  const extension = path.posix.extname(source);
  const outputExtension = sourceToOutputExtension.get(extension);
  return outputExtension ? `${source.slice(0, -extension.length)}${outputExtension}` : source;
}

function sourcePathFromEmitted(importerOutput, specifier, sourceFiles) {
  const emittedTarget = sourcePath(importerOutput, specifier);
  if (sourceFiles.has(emittedTarget)) return emittedTarget;
  const extension = path.posix.extname(emittedTarget);
  const sourceExtensions = outputToSourceExtensions.get(extension) ?? [];
  return sourceExtensions.map((sourceExtension) => `${emittedTarget.slice(0, -extension.length)}${sourceExtension}`)
    .find((candidate) => sourceFiles.has(candidate)) ?? emittedTarget;
}

function systemEntries(persistence) {
  const design = { persistence, http: "proxy", integrations: {
    auth: false, cors: false, rateLimit: false, headers: false, multipart: false, openapi: false, logger: false,
  } };
  return createSystemRuntime(design, createServerArchitecture({ units: ["notes"], portsAndAdapters: true })).entries;
}

function authoredProjects() {
  const customEntryArchitecture = createServerArchitecture({ units: ["catalog"], entries: { public: "module-api.mts" } });
  customEntryArchitecture.fastify = {
    version: 1,
    registration: "autoload",
    entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
    modules: { catalog: "src/modules/catalog/module-api.mts" },
    autoloadEntries: ["src/app/plugins/health.ts", "src/modules/*/module-api.mts"],
    routes: [],
  };
  return [
    systemEntries("memory"),
    systemEntries("postgres"),
    createServerSeedProject(createServerSeedDesign({ units: ["billing"], registration: "explicit" })).entries,
    createServerSeedProject(createServerSeedDesign({ units: ["orders"], registration: "autoload", example: true })).entries,
    createServerRuntime(createServerSeedDesign({ units: ["catalog"], registration: "autoload" }), customEntryArchitecture).entries,
  ];
}

describe("generated TypeScript module references", () => {
  it("autoloads only the configured root entry in each module directory", () => {
    const architecture = createServerArchitecture({ units: ["catalog"], entries: { public: "module-api.mts" } });
    architecture.fastify = {
      version: 1,
      registration: "autoload",
      entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
      modules: { catalog: "src/modules/catalog/module-api.mts" },
      autoloadEntries: ["src/app/plugins/health.ts", "src/modules/*/module-api.mts"],
      routes: [],
    };
    const entries = createServerRuntime(createServerSeedDesign({ units: ["catalog"], registration: "autoload" }), architecture).entries;
    const assembly = entries.find(({ path: file }) => file === "server/src/app/assembly/index.ts");

    expect(assembly.content).toContain("matchFilter: (filePath) => /^\\/?[^/]+\\/module-api\\.(?:[cm]?[jt]s)$/");
  });

  it("resolves authored source imports and their emitted module paths across generated Node suites", () => {
    for (const entries of authoredProjects()) {
      const sourceFiles = new Map(entries.filter((entry) => entry.kind === "file" && isTypeScriptSource(entry.path))
        .map((entry) => [entry.path, entry.content]));
      expect(sourceFiles.size).toBeGreaterThan(0);

      for (const [filename, text] of sourceFiles) {
        for (const specifier of moduleSpecifiers(text, filename)) {
          if (!specifier.startsWith(".")) continue;
          const target = sourcePath(filename, specifier);
          expect(sourceFiles.has(target) || entries.some((entry) => entry.kind === "file" && entry.path === target),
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
