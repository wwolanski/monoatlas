import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { discoverPackageSourceEntrypoints } from "#src/features/repository/infrastructure/observation/module-public-api.js";
import { publicEntrypointsForSettings } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import { isRuleEnabled } from "#src/features/repository/infrastructure/observation/rule-controls.js";
import { isConsumerTypeCompanion, localTypeSignatureMembers, typeDeclarationKey } from "#src/features/repository/infrastructure/observation/type-locality-ownership.js";
import { portContractSymbols } from "#src/features/repository/infrastructure/observation/type-locality-ports.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { evaluateTypeLocality, sharedTypeSignatureMembers, typesMessages } from "#src/features/rules/index.js";

interface Policy {
  enabled?: boolean;
  typeLocality?: boolean;
  packages?: Record<string, {enabled?: boolean; typeLocality?: boolean; sourceEntrypoints?: readonly string[]}>;
}
interface PublicOptions {
  featuresRoot?: string | null;
  packagesRoot?: string | null;
  packagePolicy?: Policy;
  entrypoints?: readonly string[];
}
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
  consumerProjects?: readonly { path: string; files: readonly string[] }[];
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

function packageTypeLocalityEnabled(root: string, fileName: string, packagesRoot?: string | null, packagePolicy?: Policy) {
  // Calls that predate package policy keep their original analysis behavior.
  if (packagePolicy === undefined || !packagesRoot) return true;

  const absolutePackagesRoot = path.resolve(root, packagesRoot);
  const absoluteFile = path.resolve(root, fileName);
  const relativeToPackages = path.relative(absolutePackagesRoot, absoluteFile);
  if (
    relativeToPackages.startsWith("..") ||
    path.isAbsolute(relativeToPackages)
  ) {
    return true;
  }
  if (packagePolicy.enabled === false) return false;

  const relativeFile = relativePath(root, absoluteFile);
  const matchingPackages = Object.entries(packagePolicy.packages ?? {})
    .filter(([configuredPath]) =>
      relativeFile === configuredPath ||
      relativeFile.startsWith(`${configuredPath}/`),
    )
    .sort(([left], [right]) => right.length - left.length);
  const configuredPackage = matchingPackages[0]?.[1];
  if (configuredPackage?.enabled === false) return false;
  return configuredPackage?.typeLocality ?? packagePolicy.typeLocality ?? false;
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

function collectPackageJsonFiles(directory: string, result: string[] = []) {
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectPackageJsonFiles(entryPath, result);
    else if (entry.name === "package.json") result.push(entryPath);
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
  }: PublicOptions = {},
): string[] {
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
      if (!entry.isDirectory()) continue;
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
    ? collectPackageJsonFiles(path.resolve(root, packagesRoot))
    : [];
  for (const packageJsonPath of packageJsonFiles) {
    const packageRoot = path.dirname(packageJsonPath);
    for (const entrypoint of discoverPackageSourceEntrypoints(packageRoot, {
      repositoryRoot: root,
      packagePolicy,
    })) publicApiFiles.add(path.resolve(entrypoint));
  }
  return [...publicApiFiles];
}

function loadProgram(root: string, tsconfigPath: string) {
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
  declaration: Contract["declaration"],
  sourceFile: ts.SourceFile,
  root: string,
  consumers: Iterable<string>,
  publicContract: boolean,
) {
  const location = lineAndColumn(sourceFile, declaration.name);
  return {
    code,
    name: declaration.name.text,
    file: relativePath(root, sourceFile.fileName),
    ...location,
    consumers: [...consumers]
      .map((fileName) => relativePath(root, fileName))
      .sort(),
    publicContract,
  };
}

function typeLocalityDiagnostics(contracts: Iterable<Contract>, {
  absoluteRoot,
  packagesRoot,
  packagePolicy,
  ruleControls,
}: PublicOptions & { absoluteRoot: string; ruleControls: unknown }) {
  const facts = [...contracts].map((contract) => {
    const consumers = new Set(contract.consumers);
    const definingFile = path.resolve(contract.sourceFile.fileName);
    const externalConsumers = new Set(consumers);
    externalConsumers.delete(definingFile);
    const soleConsumer = externalConsumers.size === 1 ? [...externalConsumers][0] : null;
    return { ...contract, consumers, externalConsumers, externalConsumerCount: externalConsumers.size,
      consumerCompanion: soleConsumer !== null && !isDedicatedTypeFile(soleConsumer) && isConsumerTypeCompanion(definingFile, soleConsumer) };
  });
  const signatureMembers = sharedTypeSignatureMembers(facts);
  const diagnostics = [];
  for (const contract of facts) {
    const { declaration, sourceFile, dedicated, publicContract, consumers, externalConsumers } = contract;
    const code = evaluateTypeLocality({
      dedicated, publicContract, portContract: contract.portContract,
      consumerCompanion: contract.consumerCompanion, sharedSignature: signatureMembers.has(typeDeclarationKey(declaration)),
      consumerCount: consumers.size, externalConsumerCount: externalConsumers.size,
    });
    if (code) {
      diagnostics.push(
        createDiagnostic(
          code,
          declaration,
          sourceFile,
          absoluteRoot,
          dedicated && code === "TYPE-004" ? externalConsumers : consumers,
          publicContract,
        ),
      );
    }
  }

  return diagnostics
    .filter((diagnostic) =>
      packageTypeLocalityEnabled(
        absoluteRoot,
        diagnostic.file,
        packagesRoot,
        packagePolicy,
      ),
    )
    .filter((diagnostic) =>
      isRuleEnabled(ruleControls, diagnostic.code, diagnostic.file, {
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
  lookup: (symbol: ts.Symbol) => Contract | undefined): void {
  for (const sourceFile of sourceFiles) {
    const consumer = path.resolve(sourceFile.fileName);
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      if (ts.isIdentifier(node) && !isDeclarationName(node)) {
        const symbol = canonicalSymbol(
          checker,
          checker.getSymbolAtLocation(node),
        );
        const contract = symbol ? lookup(symbol) : undefined;
        if (contract && !contract.consumers.has(consumer) && !isWithinNode(node, contract.declaration)) {
          contract.consumers.add(consumer);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
  }
}

function analyzeTypeLocalityProject({
  root = process.cwd(),
  tsconfigPath = "tsconfig.json",
  sourceRoots = DEFAULT_SOURCE_ROOTS,
  ignoredPrefixes = DEFAULT_IGNORED_PREFIXES,
  publicApiFiles,
  featuresRoot = "src/features",
  packagesRoot = "packages",
  packagePolicy,
  entrypoints,
  onObservedPath,
  eligibleFiles,
  portReferences = [],
  portRoot = root,
 }: Options & {tsconfigPath: string}): Contract[] {
  const absoluteRoot = path.resolve(root);
  const program = loadProgram(absoluteRoot, tsconfigPath);
  const normalizedSourceRoots = sourceRoots
    .filter(Boolean)
    .map((sourceRoot) => normalizePath(sourceRoot));
  const eligibleFileSet = eligibleFiles === undefined
    ? null
    : new Set([...eligibleFiles].map((file) => path.resolve(absoluteRoot, file)));
  const checker = program.getTypeChecker();
  const sourceFiles = program
    .getSourceFiles()
    .filter((sourceFile) =>
      isProductionSourceFile(
        absoluteRoot,
        sourceFile,
        normalizedSourceRoots,
        ignoredPrefixes,
      ),
    )
    .filter((sourceFile) => !eligibleFileSet || eligibleFileSet.has(path.resolve(sourceFile.fileName)));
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
      const declaration = ts.isExportAssignment(statement)
        ? null
        : ts.isInterfaceDeclaration(statement) ||
            ts.isTypeAliasDeclaration(statement)
          ? statement
          : null;
      if (!declaration?.name) continue;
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

  collectConsumers(sourceFiles, checker, (symbol) => contracts.get(symbol));

  const ports = portContractSymbols({ root: portRoot, references: portReferences, contracts, checker, eligibleFiles: sourceFileSet });
  for (const [symbol, contract] of contracts) contract.portContract = ports.has(symbol);

  return [...contracts.values()];
}

export function analyzeTypeLocality(options: Options = {}): { severity: "error" | "info" | "warning"; consumers: string[]; publicContract: boolean; line: number; column: number; code: string; name: string; file: string; }[] {
  const projects = [...new Set([
    ...(options.tsconfigPaths ?? []),
    ...(options.tsconfigPath === null ? [] : [options.tsconfigPath ?? "tsconfig.json"]),
  ].filter(Boolean))];
  const combined = new Map<string, Contract>();
  for (const tsconfigPath of projects) {
    for (const contract of analyzeTypeLocalityProject({
      ...options,
      tsconfigPath,
    })) {
      const key = typeDeclarationKey(contract.declaration);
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
  if (combined.size) for (const project of options.consumerProjects ?? []) {
    const root = path.resolve(options.root ?? process.cwd());
    const program = loadProgram(root, project.path);
    const files = project.files.flatMap((file) => {
      const source = program.getSourceFile(path.resolve(root, file));
      return source && isProductionSourceFile(root, source, ["."], options.ignoredPrefixes ?? []) ? [source] : [];
    });
    collectConsumers(files, program.getTypeChecker(), (symbol) => {
      const declaration = symbol.declarations?.find((item) => ts.isInterfaceDeclaration(item) || ts.isTypeAliasDeclaration(item));
      return declaration ? combined.get(typeDeclarationKey(declaration)) : undefined;
    });
  }
  return typeLocalityDiagnostics(combined.values(), {
    absoluteRoot: path.resolve(options.root ?? process.cwd()),
    packagesRoot: options.packagesRoot ?? "packages",
    packagePolicy: options.packagePolicy,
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
