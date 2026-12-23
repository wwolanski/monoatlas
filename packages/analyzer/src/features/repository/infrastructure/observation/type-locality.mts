import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { discoverPackageSourceEntrypoints } from "#src/features/repository/infrastructure/observation/module-public-api.js";
import { publicEntrypointsForSettings } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import { observeRepositorySelection } from "#src/features/repository/infrastructure/observation/path-selection.js";
import { isRepositoryRuleEnabled } from "#src/features/repository/infrastructure/observation/rule-controls.js";
import { isConsumerTypeCompanion, localTypeSignatureMembers, typeDeclarationKey } from "#src/features/repository/infrastructure/observation/type-locality-ownership.js";
import { portContractSymbols } from "#src/features/repository/infrastructure/observation/type-locality-ports.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { evaluateTypeLocality, sharedTypeSignatureMembers, typesMessages } from "#src/features/rules/index.js";

interface Policy {
  enabled?: boolean;
  packages?: Record<string, {enabled?: boolean; sourceEntrypoints?: readonly string[]}>;
}
interface PublicOptions {
  respectGitignore?: boolean;
  featuresRoot?: string | null;
  packagesRoot?: string | null;
  packagePolicy?: Policy;
  entrypoints?: readonly string[];
}
interface LocalReferences {
  files: Set<string>;
  consumers: Map<string, Set<string>>;
}
interface ConsumerProject { path: string; files: readonly string[] }
interface Options extends PublicOptions {
  root?: string;
  tsconfigPaths?: readonly string[];
  tsconfigPath?: string | null;
  sourceRoots?: readonly string[];
  ignoredPrefixes?: readonly string[];
  ruleControls?: unknown;
  publicApiFiles?: readonly string[];
  onObservedPath?: (file: string) => void;
  eligibleFiles?: Iterable<string>;
  consumerProjects?: readonly ConsumerProject[];
  localReferences?: ReadonlyMap<string, LocalReferences>;
  consumerIndex?: {
    ownerFiles: ReadonlySet<string>;
    projects: Map<string, Map<string, Set<string>>>;
  };
  portReferences?: Parameters<typeof portContractSymbols>[0]["references"];
  portRoot?: string;
}
interface Contract {
  declaration: ts.InterfaceDeclaration | ts.TypeAliasDeclaration;
  sourceFile: ts.SourceFile;
  consumers: Set<string>;
  dedicated: boolean;
  publicContract: boolean;
  portContract: boolean;
  signatureMembers: Set<string>;
}
// Do not retain compiler nodes (and their entire project) across programs.
type LocalityFact = Omit<Contract, "declaration" | "sourceFile"> & {
  key: string;
  file: string;
  name: string;
  line: number;
  column: number;
};
type Diagnostic = ReturnType<typeof createDiagnostic> & {severity?: string};

const DEFAULT_SOURCE_ROOTS = ["src", "packages"];
const DEFAULT_IGNORED_PREFIXES: string[] = [];

function normalizePath(value: string) {
  return path.posix
    .normalize(value.replaceAll("\\", "/"))
    .replace(/^\.\//, "");
}

function relativePath(root: string, value: string) {
  return normalizePath(path.relative(root, value));
}

function isInsideSourceRoots(relativeFile: string, sourceRoots: readonly string[]) {
  return sourceRoots.some(
    (root) =>
      root === "." ||
      relativeFile === root ||
      relativeFile.startsWith(`${root}/`),
  );
}

function isProductionSourceFile(
  root: string,
  sourceFile: ts.SourceFile,
  sourceRoots: readonly string[],
  ignoredPrefixes: readonly string[],
) {
  if (
    sourceFile.isDeclarationFile ||
    !/\.(?:[cm]?ts|tsx)$/.test(sourceFile.fileName)
  )
    return false;
  const relativeFile = relativePath(root, sourceFile.fileName);
  return (
    isInsideSourceRoots(relativeFile, sourceRoots) &&
    !ignoredPrefixes.some((prefix) => relativeFile.startsWith(prefix))
  );
}

function isDedicatedTypeFile(fileName: string) {
  if (!fileName.endsWith(".ts") || fileName.endsWith(".d.ts")) return false;
  if (/\.types(?:\.example)?\.ts$/.test(path.basename(fileName))) return true;
  return normalizePath(fileName).split("/").includes("types");
}

function isTypeDeclaration(node: ts.Node) {
  return ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);
}

function canonicalSymbol(checker: ts.TypeChecker, symbol?: ts.Symbol) {
  if (!symbol || (symbol.flags & ts.SymbolFlags.Alias) === 0) return symbol;
  let current = symbol;
  const visited = new Set<ts.Symbol>();
  while (
    current &&
    (current.flags & ts.SymbolFlags.Alias) !== 0 &&
    !visited.has(current)
  ) {
    visited.add(current);
    current = checker.getAliasedSymbol(current);
  }
  return current;
}

function moduleExports(checker: ts.TypeChecker, sourceFile: ts.SourceFile) {
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
  if (!moduleSymbol) return [];
  return checker.getExportsOfModule(moduleSymbol);
}

function exportedTargetSymbols(checker: ts.TypeChecker, sourceFile: ts.SourceFile) {
  return new Set(
    moduleExports(checker, sourceFile).map((symbol) =>
      canonicalSymbol(checker, symbol),
    ),
  );
}

function isDeclarationName(node: ts.Node) {
  const parent = node.parent;
  return isTypeDeclaration(parent) && parent.name === node;
}

function isWithinNode(node: ts.Node, ancestor: ts.Node) {
  let current = node;
  while (current && current !== ancestor) current = current.parent;
  return current === ancestor;
}

function collectPackageJsonFiles(root: string, directory: string, selection: ReturnType<typeof observeRepositorySelection>, result: string[] = []) {
  if (!fs.existsSync(directory) || !selection.mayTraverse(relativePath(root, directory))) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectPackageJsonFiles(root, entryPath, selection, result);
    else if (entry.name === "package.json" && selection.classify(relativePath(root, entryPath)).visible) result.push(entryPath);
  }
  return result;
}

export function discoverPublicApiFiles(
  root: string,
  {
    featuresRoot = "src/features",
    packagesRoot = "packages",
    packagePolicy,
    entrypoints,
    respectGitignore,
  }: PublicOptions = {},
): string[] {
  const selection = observeRepositorySelection(root, { respectGitignore, requiredPaths: Object.keys(packagePolicy?.packages ?? {}).map((item) => `${item}/package.json`) });
  const publicApiFiles = new Set<string>();
  const absoluteFeaturesRoot = featuresRoot
    ? path.resolve(root, featuresRoot)
    : null;
  if (absoluteFeaturesRoot && fs.existsSync(absoluteFeaturesRoot)) {
    const publicEntrypoints = publicEntrypointsForSettings({
      publicEntrypoints: entrypoints,
    });
    for (const entry of fs.readdirSync(absoluteFeaturesRoot, {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory() || !selection.mayTraverse(relativePath(root, path.join(absoluteFeaturesRoot, entry.name)))) continue;
      const featureRoot = path.join(absoluteFeaturesRoot, entry.name);
      for (const configuredEntrypoint of publicEntrypoints) {
        const entrypoint = path.resolve(featureRoot, configuredEntrypoint);
        const relative = path.relative(featureRoot, entrypoint);
        if (
          relative &&
          relative !== ".." &&
          !relative.startsWith(`..${path.sep}`) &&
          !path.isAbsolute(relative) &&
          fs.existsSync(entrypoint)
        ) {
          publicApiFiles.add(entrypoint);
        }
      }
    }
  }

  const packageJsonFiles = packagesRoot
    ? collectPackageJsonFiles(root, path.resolve(root, packagesRoot), selection)
    : [];
  for (const packageJsonPath of packageJsonFiles) {
    const packageRoot = path.dirname(packageJsonPath);
    for (const entrypoint of discoverPackageSourceEntrypoints(packageRoot, {
      repositoryRoot: root,
      packagePolicy,
      respectGitignore,
      selection,
    })) publicApiFiles.add(path.resolve(entrypoint));
  }
  return [...publicApiFiles];
}

export function readLocalityProject(root: string, tsconfigPath: string): ts.ParsedCommandLine {
  const configPath = path.resolve(root, tsconfigPath);
  const config = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
  if (config.error) {
    throw new Error(
      `TypeScript project "${tsconfigPath}" could not be loaded from "${configPath}": ` +
        ts.formatDiagnostic(config.error, diagnosticHost(root)),
    );
  }
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    path.dirname(configPath),
  );
  const configErrors = parsed.errors.filter(
    (diagnostic) => diagnostic.code !== 18003,
  );
  if (configErrors.length > 0) {
    throw new Error(ts.formatDiagnostics(configErrors, diagnosticHost(root)));
  }
  return parsed;
}

function createProgram(parsed: ts.ParsedCommandLine) {
  return ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
  });
}

function diagnosticHost(root: string) {
  return {
    getCanonicalFileName: (fileName: string) => relativePath(root, fileName),
    getCurrentDirectory: () => root,
    getNewLine: () => "\n",
  };
}

function lineAndColumn(sourceFile: ts.SourceFile, node: ts.Node) {
  const position = sourceFile.getLineAndCharacterOfPosition(
    node.getStart(sourceFile),
  );
  return { line: position.line + 1, column: position.character + 1 };
}

function createDiagnostic(
  code: string,
  { name, file, line, column }: LocalityFact,
  root: string,
  consumers: Iterable<string>,
  publicContract: boolean,
) {
  return {
    code,
    name, file: relativePath(root, file), line, column,
    consumers: [...consumers]
      .map((fileName) => relativePath(root, fileName))
      .sort(),
    publicContract,
  };
}

function typeLocalityDiagnostics(contracts: Iterable<LocalityFact>, {
  absoluteRoot,
  ruleControls,
}: { absoluteRoot: string; ruleControls: unknown }) {
  const facts = [...contracts].map((contract) => {
    const consumers = new Set(contract.consumers);
    const definingFile = contract.file;
    const externalConsumers = new Set(consumers);
    externalConsumers.delete(definingFile);
    const soleConsumer = externalConsumers.size === 1 ? [...externalConsumers][0] : null;
    return { ...contract, consumers, externalConsumers, externalConsumerCount: externalConsumers.size,
      consumerCompanion: soleConsumer !== null && !isDedicatedTypeFile(soleConsumer) && isConsumerTypeCompanion(definingFile, soleConsumer) };
  });
  const signatureMembers = sharedTypeSignatureMembers(facts);
  const diagnostics = [];
  for (const contract of facts) {
    const { dedicated, publicContract, consumers, externalConsumers } = contract;
    const code = evaluateTypeLocality({
      dedicated, publicContract, portContract: contract.portContract,
      consumerCompanion: contract.consumerCompanion, sharedSignature: signatureMembers.has(contract.key),
      consumerCount: consumers.size, externalConsumerCount: externalConsumers.size,
    });
    if (code) {
      diagnostics.push(
        createDiagnostic(
          code,
          contract,
          absoluteRoot,
          dedicated && code === "TYPE-004" ? externalConsumers : consumers,
          publicContract,
        ),
      );
    }
  }

  return diagnostics
    .filter((diagnostic) =>
      isRepositoryRuleEnabled(ruleControls, diagnostic.code, diagnostic.file, {
        root: absoluteRoot,
      }),
    )
    .map((diagnostic) => {
      const configured = getRuleControl(ruleControls, diagnostic.code).severity;
      return {
        ...diagnostic,
        severity: configured ?? "error",
      };
    })
    .sort(
      (left, right) =>
        left.file.localeCompare(right.file) ||
        left.line - right.line ||
        left.column - right.column ||
        left.code.localeCompare(right.code),
    );
}

function collectConsumers(sourceFiles: readonly ts.SourceFile[], checker: ts.TypeChecker,
  lookup: (symbol: ts.Symbol, node: ts.Node) => Set<string> | undefined): void {
  for (const sourceFile of sourceFiles) {
    const consumer = path.resolve(sourceFile.fileName);
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      if (ts.isIdentifier(node) && !isDeclarationName(node)) {
        const symbol = canonicalSymbol(
          checker,
          checker.getSymbolAtLocation(node),
        );
        if (symbol) lookup(symbol, node)?.add(consumer);
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
  }
}

function analyzeTypeLocalityProject(readProject: typeof readLocalityProject, {
  root = process.cwd(),
  tsconfigPath = "tsconfig.json",
  sourceRoots = DEFAULT_SOURCE_ROOTS,
  ignoredPrefixes = DEFAULT_IGNORED_PREFIXES,
  publicApiFiles,
  featuresRoot = "src/features",
  packagesRoot = "packages",
  packagePolicy,
  entrypoints,
  respectGitignore,
  onObservedPath,
  eligibleFiles,
  portReferences = [],
  portRoot = root,
  localReferences,
 }: Options & {tsconfigPath: string}): LocalityFact[] {
  const absoluteRoot = path.resolve(root);
  const project = readProject(absoluteRoot, tsconfigPath);
  const normalizedSourceRoots = sourceRoots
    .filter(Boolean)
    .map((sourceRoot) => normalizePath(sourceRoot));
  const eligibleFileSet = eligibleFiles === undefined
    ? null
    : new Set([...eligibleFiles].map((file) => path.resolve(absoluteRoot, file)));
  const isEligible = (source: ts.SourceFile) =>
    (!eligibleFileSet || eligibleFileSet.has(path.resolve(source.fileName))) &&
    isProductionSourceFile(absoluteRoot, source, normalizedSourceRoots, ignoredPrefixes);

  // With explicit project membership, syntax alone can prove there are no
  // candidate declarations. Imported files require the full compiler graph.
  if (eligibleFileSet) {
    const roots = new Set(project.fileNames.map((file) => path.resolve(file)));
    const observed: string[] = [];
    for (const file of eligibleFileSet) {
      if (!roots.has(file)) break;
      const text = ts.sys.readFile(file);
      if (text === undefined) break;
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
      if (!isEligible(source) || source.statements.some(isTypeDeclaration)) break;
      observed.push(file);
    }
    if (observed.length === eligibleFileSet.size) {
      for (const file of observed) onObservedPath?.(file);
      return [];
    }
  }

  const program = createProgram(project);
  const checker = program.getTypeChecker();
  const sourceFiles = program.getSourceFiles().filter(isEligible);
  for (const sourceFile of sourceFiles) onObservedPath?.(sourceFile.fileName);
  const sourceFileSet = new Set(
    sourceFiles.map((sourceFile) => path.resolve(sourceFile.fileName)),
  );
  const resolvedPublicApiFiles = (
    publicApiFiles ??
    discoverPublicApiFiles(absoluteRoot, {
      featuresRoot,
      packagesRoot,
      packagePolicy,
      entrypoints,
      respectGitignore,
    })
  )
    .map((fileName) => path.resolve(absoluteRoot, fileName))
    .filter((fileName) => sourceFileSet.has(fileName));

  const publicSymbols = new Set<ts.Symbol | undefined>();
  for (const fileName of resolvedPublicApiFiles) {
    const sourceFile = program.getSourceFile(fileName);
    if (!sourceFile) continue;
    for (const symbol of moduleExports(checker, sourceFile)) {
      publicSymbols.add(canonicalSymbol(checker, symbol));
    }
  }

  const contracts = new Map<ts.Symbol, Contract>();
  for (const sourceFile of sourceFiles) {
    const exportedSymbols = exportedTargetSymbols(checker, sourceFile);
    for (const statement of sourceFile.statements) {
      if (!isTypeDeclaration(statement)) continue;
      const declaration = statement;
      const symbol = canonicalSymbol(
        checker,
        checker.getSymbolAtLocation(declaration.name),
      );
      if (!symbol || !exportedSymbols.has(symbol)) continue;
      contracts.set(symbol, {
        declaration,
        sourceFile,
        consumers: new Set<string>(),
        portContract: false,
        dedicated: isDedicatedTypeFile(sourceFile.fileName),
        publicContract: publicSymbols.has(symbol),
        signatureMembers: localTypeSignatureMembers(declaration, checker),
      });
    }
  }

  if (!contracts.size) return [];

  // Only reuse a compiler observation that covers every eligible source.
  // A project may also include tests or files outside this owner's roots.
  const prior = localReferences?.get(path.resolve(absoluteRoot, tsconfigPath));
  if (prior && [...sourceFileSet].every((file) => prior.files.has(file))) {
    for (const contract of contracts.values()) {
      const paths = prior.consumers.get(typeDeclarationKey(contract.declaration));
      for (const file of paths ?? []) if (sourceFileSet.has(file)) contract.consumers.add(file);
    }
  } else {
    collectConsumers(sourceFiles, checker, (symbol, node) => {
      const contract = contracts.get(symbol);
      return contract && !isWithinNode(node, contract.declaration) ? contract.consumers : undefined;
    });
  }

  const ports = portContractSymbols({ root: portRoot, references: portReferences, contracts, checker, eligibleFiles: sourceFileSet });
  for (const [symbol, contract] of contracts) contract.portContract = ports.has(symbol);

  return [...contracts.values()].map(({ declaration, sourceFile, ...fact }) => ({
    ...fact,
    key: typeDeclarationKey(declaration),
    file: path.resolve(sourceFile.fileName),
    name: declaration.name.text,
    ...lineAndColumn(sourceFile, declaration.name),
  }));
}

// Keep only declaration identities and paths across owners. Retaining symbols
// would keep every compiler program in the worker alive until the batch ends.
function projectConsumers(readProject: typeof readLocalityProject, root: string, project: ConsumerProject,
  ignored: readonly string[], ownerFiles: ReadonlySet<string>, inputs?: string[], local?: LocalReferences) {
  const program = createProgram(readProject(root, project.path));
  for (const source of program.getSourceFiles()) inputs?.push(relativePath(root, source.fileName));
  const consumers = new Map<string, Set<string>>();
  if (!local && !program.getSourceFiles().some((source) => ownerFiles.has(path.resolve(source.fileName)))) return consumers;
  const files = project.files.flatMap((file) => {
    const source = program.getSourceFile(path.resolve(root, file));
    return source && isProductionSourceFile(root, source, ["."], ignored) ? [source] : [];
  });
  for (const source of files) local?.files.add(path.resolve(source.fileName));
  collectConsumers(files, program.getTypeChecker(), (symbol, node) => {
    if (local) for (const target of symbol.declarations ?? []) {
      if (!isTypeDeclaration(target) || !local.files.has(path.resolve(target.getSourceFile().fileName)) ||
          isWithinNode(node, target)) continue;
      const key = typeDeclarationKey(target);
      const uses = local.consumers.get(key) ?? new Set<string>();
      uses.add(path.resolve(node.getSourceFile().fileName));
      local.consumers.set(key, uses);
    }
    const declaration = symbol.declarations?.find(isTypeDeclaration);
    if (!declaration || !ownerFiles.has(path.resolve(declaration.getSourceFile().fileName))) return;
    const key = typeDeclarationKey(declaration);
    let paths = consumers.get(key);
    if (!paths) consumers.set(key, paths = new Set());
    return paths;
  });
  return consumers;
}

export function isIsolatedLintModuleWith(read: typeof fs.readFileSync, file: string): boolean {
  if (!/\.tsx?$/.test(file)) return false;
  const source = ts.createSourceFile(file, read(file, "utf8"), ts.ScriptTarget.Latest);
  return ts.isExternalModule(source) && !source.referencedFiles.length && !source.typeReferenceDirectives.length &&
    !source.libReferenceDirectives.length && !source.statements.some(ts.isModuleDeclaration);
}

export function observeProjectConsumersWith(readProject: typeof readLocalityProject, root: string, project: ConsumerProject, ignored: readonly string[],
  ownerFiles: ReadonlySet<string>, includeLocal = false): { inputs: string[]; consumers: Map<string, Set<string>>; local?: LocalReferences } {
  const inputs: string[] = [];
  const local: LocalReferences | undefined = includeLocal ? { files: new Set<string>(), consumers: new Map<string, Set<string>>() } : undefined;
  const consumers = projectConsumers(readProject, root, project, ignored, ownerFiles, inputs, local);
  return { inputs, consumers, local };
}

export function analyzeTypeLocalityWith(readProject: typeof readLocalityProject, options: Options = {}): { severity: "error" | "info" | "warning"; consumers: string[]; publicContract: boolean; line: number; column: number; code: string; name: string; file: string; }[] {
  const projects = [...new Set([
    ...(options.tsconfigPaths ?? []),
    ...(options.tsconfigPath === null ? [] : [options.tsconfigPath ?? "tsconfig.json"]),
  ].filter(Boolean))];
  const combined = new Map<string, LocalityFact>();
  for (const tsconfigPath of projects) {
    for (const contract of analyzeTypeLocalityProject(readProject, {
      ...options,
      tsconfigPath,
    })) {
      const { key } = contract;
      const previous = combined.get(key);
      if (!previous) {
        combined.set(key, contract);
        continue;
      }
      combined.set(key, {
        ...previous,
        consumers: new Set([...previous.consumers, ...contract.consumers]),
        publicContract: previous.publicContract || contract.publicContract,
        portContract: previous.portContract || contract.portContract,
        signatureMembers: new Set([...previous.signatureMembers, ...contract.signatureMembers]),
      });
    }
  }
  // External programs can supply consumers of already observed declarations.
  // Never infer owner project membership from another program's import graph.
  const ownerFiles = options.consumerIndex?.ownerFiles ?? new Set([...combined.values()].map(({ file }) => file));
  if (combined.size) for (const project of options.consumerProjects ?? []) {
    const root = path.resolve(options.root ?? process.cwd());
    const ignored = options.ignoredPrefixes ?? [];
    const key = JSON.stringify([root, project.path, project.files, ignored]);
    let consumers = options.consumerIndex?.projects.get(key);
    if (!consumers) {
      consumers = projectConsumers(readProject, root, project, ignored, ownerFiles);
      options.consumerIndex?.projects.set(key, consumers);
    }
    for (const contract of combined.values()) {
      for (const file of consumers.get(contract.key) ?? []) contract.consumers.add(file);
    }
  }
  return typeLocalityDiagnostics(combined.values(), {
    absoluteRoot: path.resolve(options.root ?? process.cwd()),
    ruleControls: options.ruleControls ?? {},
  });
}

export function formatTypeLocalityDiagnostic(diagnostic: Diagnostic): string {
  const definition = Object.values(typesMessages).find(
    (message) => message.code === diagnostic.code,
  );
  if (!definition)
    throw new Error(
      `Unknown type-locality diagnostic code: ${diagnostic.code}`,
    );
  const replacements: Record<string, string> = {
    name: diagnostic.name,
    consumer: diagnostic.consumers[0] ?? "none",
  };
  const message = definition.message.replaceAll(
    /\{\{(\w+)\}\}/g,
    (_match, key: string) => replacements[key] ?? key,
  );
  const severity = diagnostic.severity ?? "error";
  return `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}  ${severity}  ${message}`;
}

function paint(enabled: boolean, open: string, close: string, value: string) {
  return enabled ? `\u001B[${open}m${value}\u001B[${close}m` : value;
}

export function shouldUseColor({
  stream = process.stderr,
  env = process.env,
}: { stream?: {isTTY?: boolean}; env?: NodeJS.ProcessEnv } = {}): boolean {
  if ("NO_COLOR" in env || env.FORCE_COLOR === "0") return false;
  if ("FORCE_COLOR" in env) return true;
  return stream.isTTY === true;
}

export function formatTypeLocalityReport(
  diagnostics: readonly Diagnostic[],
  { root = process.cwd(), color = shouldUseColor() } = {},
): string {
  if (diagnostics.length === 0) return "Type locality: no violations";
  const groups = new Map<string, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    const entries = groups.get(diagnostic.file) ?? [];
    entries.push(diagnostic);
    groups.set(diagnostic.file, entries);
  }

  const lines = [];
  let errors = 0;
  let warnings = 0;
  let info = 0;
  for (const [file, entries] of groups) {
    const absoluteFile = path.resolve(root, file);
    lines.push(paint(color, "4", "24", absoluteFile));
    for (const diagnostic of entries) {
      const rendered = formatTypeLocalityDiagnostic(diagnostic);
      const severity = diagnostic.severity ?? "error";
      if (severity === "error") errors += 1;
      else if (severity === "warning") warnings += 1;
      else if (severity === "info") info += 1;
      const message = rendered.slice(
        rendered.indexOf(`  ${severity}  `) + `  ${severity}  `.length,
      );
      const [summary, ...details] = message.split("\n");
      const location = `${diagnostic.line}:${diagnostic.column}`.padStart(7);
      lines.push(
        `  ${paint(color, "2", "22", location)}  ${paint(color, severity === "error" ? "31" : "33", "39", severity)}  ${summary}  ${paint(color, "2", "22", "type-locality")}`,
      );
      for (const detail of details) lines.push(`           ${detail}`);
    }
    lines.push("");
  }

  const summary = `✖ ${diagnostics.length} problem${diagnostics.length === 1 ? "" : "s"} (${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}, ${info} info)`;
  lines.push(paint(color, "1;31", "22;39", summary));
  return lines.join("\n");
}
