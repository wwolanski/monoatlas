import fs from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";

import ts from "typescript";

import type { PackageCapability } from "#src/features/architecture/index.js";
import type { WorkspaceNode } from "#src/features/repository/infrastructure/observation/workspace-inventory.types.js";

interface DeclarationNode extends Pick<WorkspaceNode, "id" | "root" | "manifest"> {
  owner?: { kind: string } | null; packageContract?: { distribution: string } | null;
}

interface DeclarationEntry {
  workspaceId: string;
  host: PackageCapability;
  resolverHost?: string;
  status: string;
  target?: string | null;
}

interface DeclarationStep {
  path: string;
  line: number;
  column: number;
  specifier: string;
}

type Chain = DeclarationStep[];
interface InferenceSite { node: ts.Node; origin: ts.Node }

const packageName = (specifier: string) => specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
const inside = (parent: string, filename: string) => filename === parent || filename.startsWith(`${parent}${path.sep}`);
const declaration = (filename: string) => /\.d\.[cm]?ts$/.test(filename);
const relativePath = (root: string, filename: string) => path.relative(root, filename).split(path.sep).join("/");
function installedPackageName(filename: string) {
  const parts = filename.replaceAll("\\", "/").split("/");
  const index = parts.lastIndexOf("node_modules");
  if (index < 0 || !parts[index + 1]) return null;
  return parts[index + 1].startsWith("@") ? parts.slice(index + 1, index + 3).join("/") : parts[index + 1];
}
const moduleDeclaration = (node: ts.Node) => {
  for (let current = node; current; current = current.parent) {
    if (ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) return current;
  }
  return null;
};

interface DeclarationFacts {
  declarationEdges: (DeclarationStep & {
    workspaceId: string; surfaceWorkspaceId: string; host: PackageCapability; packageName: string | null;
    kind: "type"; status: "resolved" | "unknown"; chain: Chain;
  })[];
  typeLeaks: (Omit<DeclarationStep, "specifier"> & {
    workspaceId: string; declaredWorkspaceId: string; host: PackageCapability;
    packageName: string; symbol: string; chain: Chain;
  })[];
  unknown: { rule: string; workspaceId: string; path: string; reason: string }[];
  errors: { stage: string; code: string; field: string; message: string }[];
  observedPaths: string[];
}

/** Read existing public type surfaces. Symbol binding never emits or writes files. */
export function collectPublicDeclarationFacts({ root, inventory, declarationEntries }: {
  root: string; inventory: { nodes: readonly DeclarationNode[] }; declarationEntries: readonly DeclarationEntry[];
}): DeclarationFacts {
  const declarationEdges: (DeclarationStep & {
    workspaceId: string; surfaceWorkspaceId: string; host: PackageCapability; packageName: string | null;
    kind: "type"; status: "resolved" | "unknown"; chain: Chain;
  })[] = [];
  const typeLeaks: (Omit<DeclarationStep, "specifier"> & {
    workspaceId: string; declaredWorkspaceId: string; host: PackageCapability; packageName: string; symbol: string; chain: Chain;
  })[] = [];
  const unknown = [];
  const errors = [];
  const observedPaths = new Set<string>();
  const packages = inventory.nodes.filter((node) => node.owner?.kind === "package")
    .map((node) => ({ node, root: path.resolve(root, node.root) }))
    .sort((left, right) => right.root.length - left.root.length);
  const owningPackage = (filename: string) => packages.find((item) => inside(item.root, filename) &&
    !path.relative(item.root, filename).split(path.sep).includes("node_modules"))?.node;
  for (const entry of declarationEntries.filter((fact) => fact.status === "resolved")) {
    const owner = inventory.nodes.find((node) => node.id === entry.workspaceId);
    if (!owner?.packageContract || !entry.target) throw new Error("Resolved declaration requires a package contract and target.");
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
    const recordRead = (filename: string) => observedPaths.add(inside(root, filename) ? relativePath(root, filename) : filename);
    const resolutionHost = { ...ts.sys, readFile: (filename: string) => { recordRead(filename); return ts.sys.readFile(filename); } };
    const host = ts.createCompilerHost(options);
    const originalRead = host.readFile.bind(host);
    host.readFile = (filename: string) => {
      recordRead(filename);
      return originalRead(filename);
    };
    // Bind local/workspace declarations; third-party implementations are not inspected.
    host.resolveModuleNames = (names, from) => names.map((specifier) => {
      const resolved = ts.resolveModuleName(specifier, from, options, resolutionHost).resolvedModule;
      if (!resolved) return undefined;
      let target;
      try { target = fs.realpathSync(resolved.resolvedFileName); } catch { return undefined; }
      // External declaration files are type evidence; third-party implementations are not.
      if (!owningPackage(target) && !declaration(target)) return undefined;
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
    const visited = new Set<ts.Symbol>();
    const visitedModules = new Set<string>();
    const at = (node: ts.Node, origin = node) => {
      const locatedNode = node.getSourceFile?.() ? node : origin;
      const file = locatedNode.getSourceFile();
      const location = file.getLineAndCharacterOfPosition(locatedNode.getStart(file));
      return { path: relativePath(root, file.fileName), line: location.line + 1, column: location.character + 1 };
    };
    const noteUnknown = (node: ts.Node, reason: string, origin = node) => unknown.push({ rule: "API-007", workspaceId: owner.id, host: entry.host, ...at(node, origin), reason });
    const dependency = (specifier: string, node: ts.Node, chain: Chain, origin = node, boundTypeFile: string | null = null) => {
      const location = at(node, origin);
      const sourceFile = node.getSourceFile?.() ?? origin.getSourceFile();
      const physical = owningPackage(sourceFile.fileName) ?? owner;
      const external = !specifier.startsWith(".") && !specifier.startsWith("#");
      const name = external ? isBuiltin(specifier) ? "@types/node" : packageName(specifier) : null;
      const target = boundTypeFile ?? ts.resolveModuleName(specifier, sourceFile.fileName, options, resolutionHost).resolvedModule?.resolvedFileName;
      if (target) recordRead(target);
      const availableTypeTarget = target && (sourceDistribution || declaration(target) || path.extname(target).toLowerCase() === ".json");
      if (!isBuiltin(specifier) && !availableTypeTarget) {
        const reason = `Public declaration dependency ${specifier} has no available type target for ${entry.host}. Install/build its declared types explicitly.`;
        unknown.push({ rule: "DEPS-016", workspaceId: owner.id, host: entry.host, ...location, reason });
        errors.push({ stage: "package-contract-declarations", code: "missing-type-dependency", field: location.path,
          line: location.line, specifier, message: reason });
      }
      const step = { ...location, specifier };
      const route = [...chain, step];
      declarationEdges.push({ workspaceId: physical.id, surfaceWorkspaceId: owner.id, host: entry.host,
        ...location, specifier, packageName: name, kind: "type", status: target ? "resolved" : "unknown", chain: route });
      const installedTypesProvider = target?.replaceAll("\\", "/").match(/(?:^|\/)node_modules\/@types\/([^/]+)\//)?.[1];
      if (installedTypesProvider && name !== `@types/${installedTypesProvider}`) {
        declarationEdges.push({ workspaceId: physical.id, surfaceWorkspaceId: owner.id, host: entry.host,
          ...location, specifier, packageName: `@types/${installedTypesProvider}`, kind: "type", status: "resolved", chain: route });
      }
      if (name && physical.manifest.name !== name) {
        const evidenceNode = node.getSourceFile?.() ? node : origin;
        typeLeaks.push({ workspaceId: owner.id, declaredWorkspaceId: physical.id, host: entry.host,
          ...location, packageName: name, symbol: evidenceNode.getText().slice(0, 160), chain: route });
      }
      return route;
    };
    const visitSymbol = (symbol: ts.Symbol | undefined, chain: Chain, inferredFrom?: InferenceSite | null): void => {
      if (!symbol || visited.has(symbol)) return;
      visited.add(symbol);
      for (const node of symbol.declarations ?? []) {
        const filename = node.getSourceFile()?.fileName;
        if (!filename) continue;
        if (!owningPackage(filename)) {
          // An inferred name may refer straight to the installed symbol without a local import alias.
          const provider = inferredFrom && installedPackageName(filename);
          if (provider && inferredFrom) dependency(provider, inferredFrom.node, chain, inferredFrom.origin, filename);
          continue;
        }
        if (ts.isSourceFile(node)) { visitModule(node, chain); continue; }
        const module = moduleDeclaration(node);
        if (module?.moduleSpecifier && ts.isStringLiteralLike(module.moduleSpecifier)) {
          const route = dependency(module.moduleSpecifier.text, node, chain);
          const aliased: ts.Symbol | null = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : null;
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
    const visitNode = (node: ts.Node, chain: Chain, origin = node): void => {
      if (ts.isBlock(node)) return; // Source implementation bodies are outside public type evidence.
      if (sourceDistribution && (ts.isFunctionDeclaration(node) && !node.type || ts.isVariableDeclaration(node) && !node.type)) {
        const symbol = node.name && checker.getSymbolAtLocation(node.name);
        const type = symbol && checker.getTypeOfSymbolAtLocation(symbol, node);
        let publicType;
        try {
          publicType = type && checker.typeToTypeNode(type, node, ts.NodeBuilderFlags.NoTruncation |
            ts.NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope);
        } catch {
          publicType = undefined;
        }
        if (!publicType) {
          noteUnknown(node, "The TypeScript checker could not represent the inferred public signature for dependency tracing.", origin);
          return;
        }
        // The source package's effective exported type is its TypeScript inferred type.
        // Reify that type through the checker, then trace its aliases and import types just
        // like an explicit declaration. The implementation block remains excluded.
        visitNode(publicType, chain, node);
      }
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
        dependency(node.argument.literal.text, node, chain, origin);
      }
      const visitName = (name: ts.MemberName & { symbol?: ts.Symbol }) => {
        const symbol = checker.getSymbolAtLocation(name) ?? name.symbol;
        visitSymbol(symbol, chain, name.getSourceFile() ? null : { node: name, origin });
      };
      if (ts.isQualifiedName(node)) {
        visitName(node.right);
        return;
      }
      if (ts.isPropertyAccessExpression(node)) {
        visitName(node.name);
        return;
      }
      if (ts.isIdentifier(node)) visitName(node);
      const initializer = ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isPropertyDeclaration(node) ? node.initializer : null;
      const body = ts.isFunctionLike(node) && "body" in node ? node.body : null;
      ts.forEachChild(node, (child) => {
        if (child !== initializer && child !== body) visitNode(child, chain, origin);
      });
    };
    const visitModule = (file: ts.SourceFile, chain: Chain = []): void => {
      if (!owningPackage(file.fileName) || visitedModules.has(file.fileName)) return;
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
  const unique = <T>(items: T[]) => [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];
  return { declarationEdges: unique(declarationEdges), typeLeaks: unique(typeLeaks), unknown: unique(unknown), errors,
    observedPaths: [...observedPaths].sort() };
}
