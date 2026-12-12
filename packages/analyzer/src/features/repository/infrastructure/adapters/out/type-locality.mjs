import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { discoverPackageSourceEntrypoints } from "#src/features/repository/infrastructure/adapters/out/module-public-api.js";
import { publicEntrypointsForSettings } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import { isRuleEnabled } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { isConsumerTypeCompanion, localTypeSignatureMembers, typeDeclarationKey } from "#src/features/repository/infrastructure/adapters/out/type-locality-ownership.js";
import { portContractSymbols } from "#src/features/repository/infrastructure/adapters/out/type-locality-ports.js";
import { typesMessages } from "#src/features/rules/domain/registry/types/index.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";
import { evaluateTypeLocality, sharedTypeSignatureMembers } from "#src/features/rules/domain/type-locality.js";

const DEFAULT_SOURCE_ROOTS = ["src", "packages"];
const DEFAULT_IGNORED_PREFIXES = [];

function normalizePath(value) {
  return path.posix
    .normalize(value.replaceAll("\\", "/"))
    .replace(/^\.\//, "");
}

function relativePath(root, value) {
  return normalizePath(path.relative(root, value));
}

function isInsideSourceRoots(relativeFile, sourceRoots) {
  return sourceRoots.some(
    (root) =>
      root === "." ||
      relativeFile === root ||
      relativeFile.startsWith(`${root}/`),
  );
}

function packageTypeLocalityEnabled(root, fileName, packagesRoot, packagePolicy) {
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
  root,
  sourceFile,
  sourceRoots,
  ignoredPrefixes,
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

function isDedicatedTypeFile(fileName) {
  if (!fileName.endsWith(".ts") || fileName.endsWith(".d.ts")) return false;
  if (/\.types(?:\.example)?\.ts$/.test(path.basename(fileName))) return true;
  return normalizePath(fileName).split("/").includes("types");
}

function isTypeDeclaration(node) {
  return ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);
}

function canonicalSymbol(checker, symbol) {
  if (!symbol || (symbol.flags & ts.SymbolFlags.Alias) === 0) return symbol;
  let current = symbol;
  const visited = new Set();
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

function moduleExports(checker, sourceFile) {
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
  if (!moduleSymbol) return [];
  return checker.getExportsOfModule(moduleSymbol);
}

function exportedTargetSymbols(checker, sourceFile) {
  return new Set(
    moduleExports(checker, sourceFile).map((symbol) =>
      canonicalSymbol(checker, symbol),
    ),
  );
}

function isDeclarationName(node) {
  const parent = node.parent;
  return isTypeDeclaration(parent) && parent.name === node;
}

function isWithinNode(node, ancestor) {
  let current = node;
  while (current && current !== ancestor) current = current.parent;
  return current === ancestor;
}

function collectPackageJsonFiles(directory, result = []) {
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectPackageJsonFiles(entryPath, result);
    else if (entry.name === "package.json") result.push(entryPath);
  }
  return result;
}

export function discoverPublicApiFiles(
  root,
  {
    featuresRoot = "src/features",
    packagesRoot = "packages",
    packagePolicy,
    entrypoints,
  } = {},
) {
  const publicApiFiles = new Set();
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

function loadProgram(root, tsconfigPath) {
  const configPath = path.resolve(root, tsconfigPath);
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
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

function diagnosticHost(root) {
  return {
    getCanonicalFileName: (fileName) => relativePath(root, fileName),
    getCurrentDirectory: () => root,
    getNewLine: () => "\n",
  };
}

function lineAndColumn(sourceFile, node) {
  const position = sourceFile.getLineAndCharacterOfPosition(
    node.getStart(sourceFile),
  );
  return { line: position.line + 1, column: position.character + 1 };
}

function createDiagnostic(
  code,
  declaration,
  sourceFile,
  root,
  consumers,
  publicContract,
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

function typeLocalityDiagnostics(contracts, {
  absoluteRoot,
  packagesRoot,
  packagePolicy,
  ruleControls,
} = {}) {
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

function analyzeTypeLocalityProject({
  root = process.cwd(),
  tsconfigPath = "tsconfig.json",
  sourceRoots = DEFAULT_SOURCE_ROOTS,
  ignoredPrefixes = DEFAULT_IGNORED_PREFIXES,
  ruleControls = {},
  publicApiFiles,
  featuresRoot = "src/features",
  packagesRoot = "packages",
  packagePolicy,
  entrypoints,
  onObservedPath,
  eligibleFiles,
  portReferences = [],
  portRoot = root,
  collectContracts = false,
} = {}) {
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

  const publicSymbols = new Set();
  for (const fileName of resolvedPublicApiFiles) {
    const sourceFile = program.getSourceFile(fileName);
    if (!sourceFile) continue;
    for (const symbol of moduleExports(checker, sourceFile)) {
      publicSymbols.add(canonicalSymbol(checker, symbol));
    }
  }

  const contracts = new Map();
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
        consumers: new Set(),
        dedicated: isDedicatedTypeFile(sourceFile.fileName),
        publicContract: publicSymbols.has(symbol),
        signatureMembers: localTypeSignatureMembers(declaration, checker),
      });
    }
  }

  if (!contracts.size) return [];

  for (const sourceFile of sourceFiles) {
    const consumer = path.resolve(sourceFile.fileName);
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      if (ts.isIdentifier(node) && !isDeclarationName(node)) {
        const symbol = canonicalSymbol(
          checker,
          checker.getSymbolAtLocation(node),
        );
        const contract = symbol ? contracts.get(symbol) : undefined;
        if (contract && !contract.consumers.has(consumer) && !isWithinNode(node, contract.declaration)) {
          contract.consumers.add(consumer);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
  }

  const ports = portContractSymbols({ root: portRoot, references: portReferences, contracts, checker, eligibleFiles: sourceFileSet });
  for (const [symbol, contract] of contracts) contract.portContract = ports.has(symbol);

  if (collectContracts) return [...contracts.values()];
  return typeLocalityDiagnostics(contracts.values(), {
    absoluteRoot,
    packagesRoot,
    packagePolicy,
    ruleControls,
  });
}

export function analyzeTypeLocality(options = {}) {
  const projects = [...new Set([
    ...(options.tsconfigPaths ?? []),
    ...(options.tsconfigPath === null ? [] : [options.tsconfigPath ?? "tsconfig.json"]),
  ].filter(Boolean))];
  const combined = new Map();
  for (const tsconfigPath of projects) {
    for (const contract of analyzeTypeLocalityProject({
      ...options,
      tsconfigPath,
      collectContracts: true,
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
  return typeLocalityDiagnostics(combined.values(), {
    absoluteRoot: path.resolve(options.root ?? process.cwd()),
    packagesRoot: options.packagesRoot ?? "packages",
    packagePolicy: options.packagePolicy,
    ruleControls: options.ruleControls ?? {},
  });
}

export function formatTypeLocalityDiagnostic(diagnostic) {
  const definition = Object.values(typesMessages).find(
    (message) => message.code === diagnostic.code,
  );
  if (!definition)
    throw new Error(
      `Unknown type-locality diagnostic code: ${diagnostic.code}`,
    );
  const replacements = {
    name: diagnostic.name,
    consumer: diagnostic.consumers[0] ?? "none",
  };
  const message = definition.message.replaceAll(
    /\{\{(\w+)\}\}/g,
    (_match, key) => replacements[key] ?? key,
  );
  const severity = diagnostic.severity ?? "error";
  return `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}  ${severity}  ${message}`;
}

function paint(enabled, open, close, value) {
  return enabled ? `\u001B[${open}m${value}\u001B[${close}m` : value;
}

export function shouldUseColor({
  stream = process.stderr,
  env = process.env,
} = {}) {
  if ("NO_COLOR" in env || env.FORCE_COLOR === "0") return false;
  if ("FORCE_COLOR" in env) return true;
  return stream.isTTY === true;
}

export function formatTypeLocalityReport(
  diagnostics,
  { root = process.cwd(), color = shouldUseColor() } = {},
) {
  if (diagnostics.length === 0) return "Type locality: no violations";
  const groups = new Map();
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
