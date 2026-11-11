import fs from "node:fs";
import path from "node:path";
import { isBuiltin } from "node:module";
import ts from "typescript";

const packageName = (specifier) => specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
const inside = (parent, filename) => filename === parent || filename.startsWith(`${parent}${path.sep}`);
const declaration = (filename) => /\.d\.[cm]?ts$/.test(filename);
const relativePath = (root, filename) => path.relative(root, filename).split(path.sep).join("/");
const moduleDeclaration = (node) => {
  for (let current = node; current; current = current.parent) {
    if (ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) return current;
  }
  return null;
};

/** Read existing public type surfaces. Symbol binding never emits or writes files. */
export function collectPublicDeclarationFacts({ root, inventory, declarationEntries }) {
  const declarationEdges = [];
  const typeLeaks = [];
  const unknown = [];
  const errors = [];
  const observedPaths = new Set();
  for (const entry of declarationEntries.filter((fact) => fact.status === "resolved")) {
    const owner = inventory.nodes.find((node) => node.id === entry.workspaceId);
    const entryPath = path.resolve(root, entry.target);
    const sourceDistribution = owner.packageContract.distribution === "source";
    if (!declaration(entryPath) && !sourceDistribution) {
      unknown.push({ rule: "DEPS-016", workspaceId: owner.id, path: entry.target,
        reason: "The publishable types export does not select an emitted declaration file. Build and expose its .d.ts entry explicitly." });
      continue;
    }
    const options = { noEmit: true, noLib: true, types: [], skipLibCheck: true, resolveJsonModule: true,
      module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
      customConditions: [entry.resolverHost ?? entry.host] };
    const recordRead = (filename) => observedPaths.add(inside(root, filename) ? relativePath(root, filename) : filename);
    const resolutionHost = { ...ts.sys, readFile: (filename) => { recordRead(filename); return ts.sys.readFile(filename); } };
    const host = ts.createCompilerHost(options);
    const originalRead = host.readFile;
    host.readFile = (filename) => {
      recordRead(filename);
      return originalRead(filename);
    };
    // Bind local/workspace declarations; third-party implementations are not inspected.
    host.resolveModuleNames = (names, from) => names.map((specifier) => {
      const resolved = ts.resolveModuleName(specifier, from, options, resolutionHost).resolvedModule;
      if (!resolved) return undefined;
      let target;
      try { target = fs.realpathSync(resolved.resolvedFileName); } catch { return undefined; }
      if (!inventory.nodes.some((node) => node.owner?.kind === "package" && inside(path.resolve(root, node.root), target))) return undefined;
      if (!declaration(target) && path.extname(target).toLowerCase() !== ".json" && !sourceDistribution) return undefined;
      return { ...resolved, resolvedFileName: target };
    });
    const program = ts.createProgram([entryPath], options, host);
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(entryPath);
    if (!source) {
      errors.push({ stage: "package-contract-declarations", code: "read-error", field: entry.target, message: "Could not read the selected public declaration." });
      continue;
    }
    for (const diagnostic of program.getSyntacticDiagnostics()) {
      errors.push({ stage: "package-contract-declarations", code: "parse-error",
        field: relativePath(root, diagnostic.file?.fileName ?? entryPath), message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n") });
    }
    const visited = new Set();
    const visitedModules = new Set();
    const at = (node) => {
      const file = node.getSourceFile();
      const location = file.getLineAndCharacterOfPosition(node.getStart(file));
      return { path: relativePath(root, file.fileName), line: location.line + 1, column: location.character + 1 };
    };
    const noteUnknown = (node, reason) => unknown.push({ rule: "API-007", workspaceId: owner.id, host: entry.host, ...at(node), reason });
    const dependency = (specifier, node, chain) => {
      const location = at(node);
      const physical = inventory.nodes.filter((item) => item.owner?.kind === "package" &&
        inside(path.resolve(root, item.root), node.getSourceFile().fileName)).sort((a, b) => b.root.length - a.root.length)[0] ?? owner;
      const external = !specifier.startsWith(".") && !specifier.startsWith("#");
      const name = external ? isBuiltin(specifier) ? "@types/node" : packageName(specifier) : null;
      const resolved = ts.resolveModuleName(specifier, node.getSourceFile().fileName, options, resolutionHost).resolvedModule;
      if (resolved) recordRead(resolved.resolvedFileName);
      const availableTypeTarget = resolved && (sourceDistribution || declaration(resolved.resolvedFileName) ||
        path.extname(resolved.resolvedFileName).toLowerCase() === ".json");
      if (!isBuiltin(specifier) && !availableTypeTarget) {
        const reason = `Public declaration dependency ${specifier} has no available type target for ${entry.host}. Install/build its declared types explicitly.`;
        unknown.push({ rule: "DEPS-016", workspaceId: owner.id, host: entry.host, ...location, reason });
        errors.push({ stage: "package-contract-declarations", code: "missing-type-dependency", field: location.path,
          line: location.line, specifier, message: reason });
      }
      const step = { ...location, specifier };
      const route = [...chain, step];
      declarationEdges.push({ workspaceId: physical.id, surfaceWorkspaceId: owner.id, host: entry.host,
        ...location, specifier, packageName: name, kind: "type", status: resolved ? "resolved" : "unknown", chain: route });
      const installedTypesProvider = resolved?.resolvedFileName.replaceAll("\\", "/").match(/(?:^|\/)node_modules\/@types\/([^/]+)\//)?.[1];
      if (installedTypesProvider && name !== `@types/${installedTypesProvider}`) {
        declarationEdges.push({ workspaceId: physical.id, surfaceWorkspaceId: owner.id, host: entry.host,
          ...location, specifier, packageName: `@types/${installedTypesProvider}`, kind: "type", status: "resolved", chain: route });
      }
      if (name && physical.manifest.name !== name) {
        typeLeaks.push({ workspaceId: owner.id, declaredWorkspaceId: physical.id, host: entry.host,
          ...location, packageName: name, symbol: node.getText().slice(0, 160), chain: route });
      }
      return route;
    };
    const visitSymbol = (symbol, chain) => {
      if (!symbol || visited.has(symbol)) return;
      visited.add(symbol);
      for (const node of symbol.declarations ?? []) {
        if (ts.isSourceFile(node)) { visitModule(node, chain); continue; }
        const module = moduleDeclaration(node);
        if (module?.moduleSpecifier && ts.isStringLiteralLike(module.moduleSpecifier)) {
          const route = dependency(module.moduleSpecifier.text, node, chain);
          const aliased = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : null;
          if (aliased && aliased !== symbol) visitSymbol(aliased, route);
          continue;
        }
        if (ts.isExportSpecifier(node)) {
          visitSymbol(checker.getSymbolAtLocation(node.propertyName ?? node.name), chain);
          if (symbol.flags & ts.SymbolFlags.Alias) visitSymbol(checker.getAliasedSymbol(symbol), chain);
          continue;
        }
        visitNode(node, chain);
      }
    };
    const visitNode = (node, chain) => {
      if (ts.isBlock(node)) return; // Source implementation bodies are outside public type evidence.
      if ([ts.SyntaxKind.ConditionalType, ts.SyntaxKind.MappedType, ts.SyntaxKind.InferType].includes(node.kind)) {
        noteUnknown(node, "Conditional, mapped, and inferred type transformations require semantic review beyond bounded public symbol tracing.");
      }
      if (sourceDistribution && (ts.isFunctionDeclaration(node) && !node.type || ts.isVariableDeclaration(node) && !node.type)) {
        noteUnknown(node, "The source export has an inferred signature. Add an explicit type annotation that preserves its intended public signature, or deliberately change the package contract and export to publish the emitted .d.ts surface; building declarations alone does not change a source distribution.");
      }
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
        dependency(node.argument.literal.text, node, chain);
      }
      if (ts.isQualifiedName(node)) {
        visitSymbol(checker.getSymbolAtLocation(node.right), chain);
        return;
      }
      if (ts.isPropertyAccessExpression(node)) {
        visitSymbol(checker.getSymbolAtLocation(node.name), chain);
        return;
      }
      if (ts.isIdentifier(node)) visitSymbol(checker.getSymbolAtLocation(node), chain);
      ts.forEachChild(node, (child) => visitNode(child, chain));
    };
    const visitModule = (file, chain = []) => {
      if (visitedModules.has(file.fileName)) return;
      visitedModules.add(file.fileName);
      if (path.extname(file.fileName).toLowerCase() === ".json") return;
      const symbol = checker.getSymbolAtLocation(file);
      if (!symbol) { noteUnknown(file, "The selected types entry is not a recognized external module."); return; }
      for (const exported of checker.getExportsOfModule(symbol)) visitSymbol(exported, chain);
      for (const statement of file.statements) {
        if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
        const route = dependency(statement.moduleSpecifier.text, statement, chain);
        if (!statement.exportClause) {
          const target = checker.getSymbolAtLocation(statement.moduleSpecifier);
          for (const declaration of target?.declarations ?? []) if (ts.isSourceFile(declaration)) visitModule(declaration, route);
        }
      }
      for (const reference of file.typeReferenceDirectives) {
        dependency(reference.fileName.startsWith("@") ? reference.fileName : `@types/${reference.fileName}`, file, chain);
      }
    };
    visitModule(source);
  }
  const unique = (items) => [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];
  return { declarationEdges: unique(declarationEdges), typeLeaks: unique(typeLeaks), unknown: unique(unknown), errors,
    observedPaths: [...observedPaths].sort() };
}
