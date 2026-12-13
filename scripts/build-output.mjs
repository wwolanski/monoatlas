import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

export const validator = "features/analysis/domain/run-validators.js";
const typeOnly = new Set(["features/architecture/domain/model.d.ts", "features/rules/domain/registry/model.d.ts"]);

// Retire each obligation when its JS implementation and declaration become one TS file.
const ownedContracts = [
  "features/architecture/domain/http-runtime-options", "features/architecture/domain/owner-architecture-config",
  "features/architecture/domain/repository-model", "features/architecture/domain/testing-system",
  "features/changes/composition/decision-preview", "features/rules/domain/rule-applications",
  "features/testing/domain/test-evidence", "public/architecture", "public/http", "public/testing",
];

export function inventory(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      if (!entry.isFile()) throw new Error(`Expected a regular file: ${entry.name}`);
      return relative(root, join(entry.parentPath, entry.name)).split(sep).join("/");
    }).sort();
}

export function outputs(files, analyzer) {
  const sources = new Map();
  if (analyzer) sources.set(validator, null);
  const declarations = [];
  for (const file of files) {
    if (/\.d\.m?ts$/.test(file)) {
      declarations.push(file);
      continue;
    }
    if (!/\.(?:m?[jt]s|json)$/.test(file)) throw new Error(`Unknown package source: ${file}`);
    const target = file.replace(/\.(m?)ts$/, ".$1js");
    if (sources.has(target)) throw new Error(`Multiple producers for ${target}`);
    sources.set(target, file);
  }
  for (const file of declarations) {
    const target = file.replace(/\.d\.(m?)ts$/, ".$1js");
    if (!sources.has(target) && analyzer && typeOnly.has(file)) continue;
    if (!sources.has(target) || (sources.get(target) && sources.get(target) !== target)) {
      throw new Error(`Orphan or shadowing declaration: ${file}`);
    }
  }
  if (analyzer) {
    for (const name of ownedContracts) {
      if (sources.get(name + ".js") === name + ".js" && !declarations.includes(name + ".d.ts")) {
        throw new Error(`Missing owned JS declaration: ${name}.d.ts`);
      }
    }
  }
  return { sources, declarations };
}

function check(diagnostics) {
  if (diagnostics.length) throw new Error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: (file) => file, getCurrentDirectory: process.cwd, getNewLine: () => "\n",
  }));
}

function compile(root, outDir, files, paths) {
  const config = ts.readConfigFile(join(root, "tsconfig.build.json"), ts.sys.readFile);
  if (config.error) check([config.error]);
  const { options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root, { outDir });
  check(errors);
  Object.assign(options.paths, paths);
  // Never let NodeNext fall back to a previous package build for a deleted source.
  const host = ts.createCompilerHost(options);
  const exists = host.fileExists;
  host.fileExists = (file) => !resolve(file).startsWith(join(root, "dist") + sep) && exists(file);
  const program = ts.createProgram(files.filter((file) => !file.endsWith(".json"))
    .map((file) => join(root, "src", file)), options, host);
  const result = program.emit();
  check(result.diagnostics);
  if (result.emitSkipped) throw new Error(`No output for ${root}`);
}

function validateMap(outDir, target, source) {
  const path = join(outDir, target + ".map");
  const map = JSON.parse(readFileSync(path, "utf8"));
  if (map.sources.length !== 1 || resolve(dirname(path), map.sources[0]) !== source) {
    throw new Error(`Invalid source map: ${target}`);
  }
  map.sourcesContent = [readFileSync(source, "utf8")];
  writeFileSync(path, JSON.stringify(map));
}

export function emit(root, outDir, paths = {}, generate) {
  const src = join(root, "src");
  const files = inventory(src);
  const analyzer = root.endsWith(sep + "analyzer");
  const { sources, declarations } = outputs(files, analyzer);
  compile(root, outDir, files, paths);
  generate?.();
  for (const [target, file] of sources) {
    if (target.endsWith(".json")) {
      mkdirSync(dirname(join(outDir, target)), { recursive: true });
      copyFileSync(join(src, file), join(outDir, target));
      continue;
    }
    const declaration = target.replace(/\.(m?)js$/, ".d.$1ts");
    if (!file) {
      const map = JSON.parse(readFileSync(join(outDir, target + ".map"), "utf8"));
      if (!readFileSync(join(outDir, target)).length || !map.sourcesContent?.[0]) {
        throw new Error(`Missing generated module or inline source: ${target}`);
      }
      if (!declarations.includes(declaration)) throw new Error(`Missing ${declaration}`);
      continue;
    }
    validateMap(outDir, target, join(src, file));
    if (!declarations.includes(declaration)) validateMap(outDir, declaration, join(src, file));
  }
  // Existing JS contracts win over candidate declarations inferred by TypeScript.
  for (const file of declarations) {
    mkdirSync(dirname(join(outDir, file)), { recursive: true });
    copyFileSync(join(src, file), join(outDir, file));
    rmSync(join(outDir, file + ".map"), { force: true });
  }
  if (analyzer) writeFileSync(join(outDir, "runtime-files.json"), JSON.stringify([...sources.keys()].sort()));
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const exports = {};
  const contracts = declarations.map((file) => join(outDir, file));
  function verify(target) {
    if (typeof target === "object") return Object.values(target).forEach(verify);
    if (!target.startsWith("./dist/") || target.includes("..")) throw new Error(`Invalid target ${target}`);
    const path = join(outDir, target.slice(7));
    readFileSync(path);
    if (path.endsWith(".d.ts")) contracts.push(path);
  }
  if (manifest.main) verify(manifest.main);
  for (const [subpath, conditions] of Object.entries(manifest.exports)) {
    verify(conditions);
    exports[manifest.name + subpath.slice(1)] = [join(outDir, conditions.types.slice(7))];
  }
  // Only public declarations and their dependencies belong in the distribution.
  // Check in isolation, using the staged package aliases instead of published dist.
  const alias = analyzer ? "#src/*" : "#cli/*";
  const consumer = ts.createProgram(contracts, {
    strict: true, noEmit: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ES2024,
    types: ["node"], paths: { ...paths, [alias]: [join(outDir, "*")] },
  });
  check(ts.getPreEmitDiagnostics(consumer));
  for (const file of inventory(outDir)) {
    if (!/\.d\.m?ts$/.test(file)) continue;
    const path = join(outDir, file);
    if (!consumer.getSourceFile(path)) {
      rmSync(path);
      rmSync(path + ".map", { force: true });
    }
  }
  return exports;
}
