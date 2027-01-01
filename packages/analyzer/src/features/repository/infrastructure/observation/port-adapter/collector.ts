import path from "node:path";

import ts from "typescript";

import type { PortAdapterLocation, PortAdapterRelation, PortAdapterBinding, PortAdapterUse } from "#src/features/architecture/index.js";
import type { SemanticTypeFact } from "#src/features/repository/application/ports/in/types/semantic-port-observation-port.js";
import { isConfiguredAliasSpecifier } from "#src/features/repository/domain/module-specifier-contract.js";
import { normalizeRepositoryTarget } from "#src/features/repository/infrastructure/observation/inspect-path.js";
import { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import { createSourceLoader, sourceLocation, staticName } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";
import type { SourceModule } from "#src/features/repository/infrastructure/observation/port-adapter/ast.types.js";
import type { AdapterPoint, BoundaryNode, CollectedSymbol, CollectorOptions, CompositionEntry, Direction, PortContract, Reference, References, TypeTarget, UnknownFact } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import { moduleRecords, resolveExport } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";
import type { ExportResolution, ImportedName, ModuleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";
import { isZodTypeComputation } from "#src/features/repository/infrastructure/observation/port-adapter/zod-type-computation.js";
import { semanticDigest } from "#src/features/repository/infrastructure/observation/semantic-inputs.js";

type Substitutions = Map<ts.TypeParameterDeclaration, { file: string; type: ts.TypeNode }>;

const PORT_NODE = "feature.ports-dir";
const PORT_IN_NODE = "feature.ports-in-dir";
const PORT_OUT_NODE = "feature.ports-out-dir";
const ADAPTER_IN_NODE = "feature.adapters-in-dir";
const ADAPTER_OUT_NODE = "feature.adapters-out-dir";
const BUILTIN_TYPES = new Set([
  "AbortController", "AbortSignal", "any", "bigint", "boolean", "never", "number", "object", "string", "symbol", "unknown", "void",
  "Array", "AsyncIterable", "Date", "Error", "Function", "Iterable", "Map", "Promise", "ReadonlyArray", "ReadonlyMap", "ReadonlySet", "Record", "Set",
  "Uint8Array",
  "Partial", "Pick", "Omit", "Required", "Readonly", "Exclude", "Extract", "NonNullable", "Parameters", "ReturnType",
  "Awaited",
]);

const slash = (value: string) => value.replaceAll(path.sep, "/");
const within = (file: string, boundary: string) => file === boundary || file.startsWith(`${boundary}/`);
const sourceFile = (file: string) => /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i.test(file);

function lexicalTypeParameter(node: ts.Node, name: string) {
  for (let current = node.parent, child = node; current; child = current, current = current.parent) {
    // A direct "T extends infer U" binds U only in the true branch.
    if (ts.isConditionalTypeNode(current) && child === current.trueType && ts.isInferTypeNode(current.extendsType)
      && current.extendsType.typeParameter.name.text === name) {
      return current.extendsType.typeParameter;
    }
    if (ts.isMappedTypeNode(current) && child !== current.typeParameter && current.typeParameter.name.text === name) {
      return current.typeParameter;
    }
    const parameter = (current as ts.Node & { typeParameters?: readonly ts.TypeParameterDeclaration[] }).typeParameters?.find((candidate) =>
      ts.isIdentifier(candidate.name) && candidate.name.text === name);
    if (parameter) return parameter;
  }
  return null;
}

function lexicalTypeAlias(node: ts.Node, name: string): ts.TypeAliasDeclaration | null {
  for (let scope = node.parent; scope; scope = scope.parent) {
    const statements = ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope) ? scope.statements : undefined;
    const alias = statements?.find((statement): statement is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(statement) && statement.name.text === name);
    if (alias) return alias;
  }
  return null;
}

export function normalizeReferences(references: References): readonly Reference[] {
  if (!references) return [];
  return "nodes" in references ? [references] : references;
}

function referenceNodes(references: References) {
  return normalizeReferences(references).flatMap((reference) => reference?.nodes ?? []);
}

function nodeForFile(filename: string, root: string, references: References) {
  const relative = slash(path.relative(root, filename));
  return referenceNodes(references)
    .filter((node) => typeof node.path === "string" && within(relative, node.path))
    .sort((left, right) => right.path.length - left.path.length)[0] ?? null;
}

function boundaryForOwner(owner: string, nodeId: string, references: References, file?: string) {
  return referenceNodes(references).find((node) => node.owner === owner && node.nodeId === nodeId &&
    (file === undefined || within(file, node.path))) ?? null;
}

function absolutePath(root: string, filename: string) {
  return path.normalize(normalizeRepositoryTarget(root, path.isAbsolute(filename) ? filename : path.resolve(root, filename)));
}

function typeNameParts(node: ts.Node): string[] | null {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isQualifiedName(node) || ts.isPropertyAccessExpression(node)) {
    const left = typeNameParts(ts.isQualifiedName(node) ? node.left : node.expression);
    const right = ts.isQualifiedName(node) ? node.right : node.name;
    return left ? [...left, right.text] : null;
  }
  return null;
}

export function declarationTypeNodes(declaration: ts.Node & { name?: ts.Node }, module: ModuleRecords): ts.TypeNode[] {
  const found = [];
  if (ts.isFunctionDeclaration(declaration)) {
    if (declaration.type) found.push(declaration.type);
  } else if (ts.isVariableDeclaration(declaration)) {
    if (declaration.type) found.push(declaration.type);
    let initializer = declaration.initializer;
    while (initializer && (ts.isParenthesizedExpression(initializer) || ts.isAsExpression(initializer) || ts.isTypeAssertionExpression(initializer))) {
      initializer = initializer.expression;
    }
    if (initializer && ts.isSatisfiesExpression(initializer)) found.push(initializer.type);
    if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) && initializer.type) {
      found.push(initializer.type);
    }
    for (const tag of [...ts.getJSDocTags(declaration), ...ts.getJSDocTags(declaration.parent)]) {
      if ((ts.isJSDocTypeTag(tag) || ts.isJSDocSatisfiesTag(tag) || ts.isJSDocReturnTag(tag)) && tag.typeExpression?.type) {
        found.push(tag.typeExpression.type);
      }
    }
  }
  if (ts.isFunctionDeclaration(declaration)) {
    for (const tag of ts.getJSDocTags(declaration)) {
      if ((ts.isJSDocTypeTag(tag) || ts.isJSDocSatisfiesTag(tag) || ts.isJSDocReturnTag(tag)) && tag.typeExpression?.type) {
        found.push(tag.typeExpression.type);
      }
    }
  }
  if (found.length === 0 && declaration.name && ts.isIdentifier(declaration.name)) {
    const typedef = module.typedefs.get(declaration.name.text);
    if (typedef) found.push(typedef);
  }
  return found;
}

function portDeclaration(declaration: ts.Node, indexedAccessOperation: (type: ts.IndexedAccessTypeNode) => boolean | null,
  pickedOperations: (type: ts.TypeNode) => readonly (boolean | null)[]) {
  if (!declaration) return false;
  let unresolved = false;
  const operation = (member: ts.TypeElement) => {
    if (ts.isMethodSignature(member) || ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member)) return true;
    if (!ts.isPropertySignature(member) || !member.type) return false;
    if (ts.isFunctionTypeNode(member.type)) return true;
    if (ts.isTypeLiteralNode(member.type)) {
      return member.type.members.some((entry) => ts.isCallSignatureDeclaration(entry) || ts.isConstructSignatureDeclaration(entry));
    }
    if (ts.isIndexedAccessTypeNode(member.type)) {
      const resolved = indexedAccessOperation(member.type);
      if (resolved === null) unresolved = true;
      return resolved === true;
    }
    return false;
  };
  const operationBearingType = (type: ts.TypeNode): boolean => {
    if (ts.isParenthesizedTypeNode(type)) return operationBearingType(type.type);
    if (ts.isFunctionTypeNode(type)) return true;
    if (ts.isTypeLiteralNode(type)) return type.members.some(operation);
    if (ts.isIntersectionTypeNode(type)) return type.types.some(operationBearingType);
    const statuses = pickedOperations(type);
    if (statuses.includes(null)) unresolved = true;
    return statuses.includes(true);
  };
  if (ts.isJSDocTypeLiteral(declaration)) {
    return !declaration.isArrayType && (declaration.jsDocPropertyTags ?? []).some((property) => {
      const type = property.typeExpression?.type;
      return type && (type.kind === ts.SyntaxKind.JSDocFunctionType || operationBearingType(type));
    });
  }
  if (ts.isInterfaceDeclaration(declaration)) return declaration.members.some(operation) || (unresolved ? null : false);
  if (ts.isTypeLiteralNode(declaration)) return declaration.members.some(operation) || (unresolved ? null : false);
  if (ts.isFunctionTypeNode(declaration)) return true;
  if (!ts.isTypeAliasDeclaration(declaration)) return false;
  const type = declaration.type;
  if (ts.isIntersectionTypeNode(type) && declaration.typeParameters?.length) return false;
  return operationBearingType(type) || (unresolved ? null : false);
}

function declarationName(declaration: ts.Node & { name?: ts.Node }) {
  if (declaration.name && ts.isIdentifier(declaration.name)) return declaration.name.text;
  if (ts.isVariableDeclaration(declaration)) return null;
  return null;
}

interface ComputedType {
  fact: SemanticTypeFact;
  definitions: ReadonlyMap<number, SemanticTypeFact>;
}

function semanticView(fact: SemanticTypeFact): ComputedType {
  const definitions = new Map<number, SemanticTypeFact>();
  function visit(value: SemanticTypeFact) {
    if (value.id !== undefined) definitions.set(value.id, value);
    for (const part of value.parts ?? []) visit(part);
    for (const member of Object.values(value.members ?? {})) visit(member);
    for (const index of value.index ?? []) visit(index.type);
  }
  visit(fact);
  return { fact, definitions };
}

function semanticDefinition(fact: SemanticTypeFact, definitions: ComputedType["definitions"]): SemanticTypeFact {
  return fact.reference === undefined ? fact : definitions.get(fact.reference) ?? { reason: "unresolved-semantic-reference" };
}

type SemanticIndex = { kind: "literal"; name: string } | { kind: "number" | "string" };

function selectSemanticMember(fact: SemanticTypeFact, definitions: ComputedType["definitions"], key: SemanticIndex): SemanticTypeFact {
  const value = semanticDefinition(fact, definitions);
  if (value.reason) return value;
  if (key.kind === "literal" && value.members && Object.hasOwn(value.members, key.name)) return value.members[key.name];
  if (value.parts && !value.container && !value.intersection) {
    return { parts: value.parts.map((part) => selectSemanticMember(part, definitions, key)) };
  }
  const numeric = key.kind === "number" || key.kind === "literal" && /^(0|[1-9]\d*)$/.test(key.name);
  if (numeric && ["Array", "ReadonlyArray"].includes(value.container ?? "")) {
    return value.parts?.[0] ?? { reason: "unresolved-semantic-index" };
  }
  if (key.kind === "number" && value.container === "tuple") return { parts: value.parts };
  if (value.index?.some(({ key: indexKey }) => indexKey === "unsupported")) return { reason: "unresolved-semantic-index" };
  const index = (numeric && value.index?.find(({ key: indexKey }) => indexKey === "number")) ||
    value.index?.find(({ key: indexKey }) => indexKey === "string");
  return index ? index.type : { reason: "unresolved-semantic-index" };
}

function semanticIndex(node: ts.TypeNode): SemanticIndex | null {
  if (node.kind === ts.SyntaxKind.NumberKeyword) return { kind: "number" };
  if (node.kind === ts.SyntaxKind.StringKeyword) return { kind: "string" };
  if (ts.isLiteralTypeNode(node) && (ts.isStringLiteral(node.literal) || ts.isNumericLiteral(node.literal))) {
    return { kind: "literal", name: node.literal.text };
  }
  return null;
}

function visitSemanticType(
  { fact, definitions }: ComputedType,
  expectedOwner: string,
  adapterMode: boolean,
  markUnknown: (reason: string) => void,
  semanticPortOrigins: (fact: SemanticTypeFact, expectedOwner: string, unknown: (reason: string) => void) => ExportResolution[],
  visitOrigin: (origin: ExportResolution) => void,
): void {
  const visited = new Set<SemanticTypeFact>();
  const visitFact = (entry: SemanticTypeFact, adapterRoot = true) => {
    const value = semanticDefinition(entry, definitions);
    if (visited.has(value)) return;
    visited.add(value);
    if (value.reason) {
      markUnknown(value.reason);
      return;
    }
    const origins = semanticPortOrigins(value, expectedOwner, markUnknown);
    if (origins.length) {
      if (adapterMode && !adapterRoot) markUnknown("unsupported-semantic-adapter-wrapper");
      else for (const origin of origins) visitOrigin(origin);
      return;
    }
    if (value.callable) {
      markUnknown("unresolved-semantic-callable-owner");
      return;
    }
    for (const part of value.parts ?? []) visitFact(part, adapterRoot && (value.container === "Promise" || value.intersection === true));
    if (value.intersection || value.container === "tuple") return;
    for (const member of Object.values(value.members ?? {})) visitFact(member, false);
    for (const index of value.index ?? []) visitFact(index.type, false);
  };
  visitFact(fact);
}

export class PortAdapterFactCollector {
  readonly symbols = new Map<string, CollectedSymbol>();
  readonly relations: PortAdapterRelation[] = [];
  readonly bindings: PortAdapterBinding[] = [];
  readonly compositionEntries: CompositionEntry[] = [];
  readonly adapterPoints: AdapterPoint[] = [];
  readonly portContracts: PortContract[] = [];
  readonly uses: PortAdapterUse[] = [];
  readonly unknown: UnknownFact[] = [];
  readonly relationKeys = new Set<string>();
  readonly useKeys = new Set<string>();
  readonly unknownKeys = new Set<string>();
  readonly root;
  readonly settings;
  readonly semanticPortTypes;
  readonly references;
  readonly resolveTypeSpecifier;
  readonly loader;
  files;

  constructor({ root, settings, semanticPortTypes, references, files, sources, resolveTypeSpecifier }: CollectorOptions) {
    this.root = path.resolve(root ?? settings?.root ?? process.cwd());
    this.settings = settings ?? {};
    this.semanticPortTypes = semanticPortTypes;
    this.references = references;
    this.resolveTypeSpecifier = resolveTypeSpecifier;
    this.files = [...new Set((files ?? []).map((file) => absolutePath(this.root, file)).filter(sourceFile))];
    this.loader = createSourceLoader({ root: this.root, sources });
  }

  location(file: string, node: ts.Node): { file: string; line: number; column: number; } {
    const relative = slash(path.relative(this.root, file));
    const module = this.loader.load(file);
    if (!module) throw new Error(`Source file unavailable: ${file}`);
    return sourceLocation(module.sourceFile, node, relative);
  }

  addUnknown(file: string, node: ts.Node | null, reason: string, extra: Record<string, unknown> = {}): void {
    const location = node ? this.location(file, node) : { file: slash(path.relative(this.root, file)), line: 1, column: 1 };
    const key = `${location.file}:${location.line}:${location.column}:${reason}`;
    if (this.unknownKeys.has(key)) return;
    this.unknownKeys.add(key);
    this.unknown.push({ ...location, reason, ...extra });
  }

  addUse(use: PortAdapterUse): void {
    const key = JSON.stringify([use.owner, use.port, use.sourceSymbol, use.candidateSymbol, use.site.file,
      use.site.line, use.site.column, use.kind, use.context, use.status, use.reason]);
    if (this.useKeys.has(key)) return;
    this.useKeys.add(key);
    this.uses.push(use);
  }

  addSymbol(owner: string, file: string, name: string, responsibility: string, declaration: ts.Node, direction: Direction | null = null): CollectedSymbol {
    const relative = slash(path.relative(this.root, file));
    const id = `${owner}::${relative}#${name}`;
    const module = this.loader.load(file);
    if (!module) throw new Error(`Source file unavailable: ${file}`);
    const location = sourceLocation(module.sourceFile, declaration, relative);
    const existing = this.symbols.get(id);
    if (existing) {
      if (!existing.responsibilities.includes(responsibility)) existing.responsibilities.push(responsibility);
      if (direction && !existing.direction) existing.direction = direction;
      return existing;
    }
    const symbol = { id, owner, file: relative, name, responsibilities: [responsibility], location,
      ...(direction ? { direction } : {}) };
    this.symbols.set(id, symbol);
    return symbol;
  }

  addRelation(kind: PortAdapterRelation["kind"], source: string, target: string, location: PortAdapterLocation, provenance: string): void {
    const key = `${kind}:${source}:${target}:${location.file}:${location.line}:${provenance}`;
    if (this.relationKeys.has(key)) return;
    this.relationKeys.add(key);
    this.relations.push({ kind, source, target, location, provenance, recognition: "recognized" });
  }

  resolveSpecifier(importerPath: string, specifier: string, kind: "type" | "value" = /\.d\.[cm]?ts$/i.test(importerPath) ? "type" : "value"): { file: string; reason?: never } | { file: null; reason: string } {
    const request = {
      importerPath,
      specifier,
      kind,
      settings: this.settings,
      cwd: this.root,
      resolverContext: this.settings?.resolverContext,
    };
    const resolution = resolveModuleSpecifier(request);
    if (!resolution) {
      const alias = this.settings?.alias;
      const local = specifier.startsWith(".") || specifier.startsWith("#") || path.isAbsolute(specifier) ||
        isConfiguredAliasSpecifier(specifier, alias);
      if (!local && this.resolveTypeSpecifier) {
        const importer = slash(path.relative(this.root, importerPath));
        const workspaceType = this.resolveTypeSpecifier({ path: importer, specifier, kind: "type", form: "import", host: "node" });
        if (workspaceType?.status === "resolved" && workspaceType.toWorkspaceId) {
          const target = workspaceType.sourceTarget ?? workspaceType.target;
          if (typeof target === "string") return { file: path.resolve(this.root, target) };
        }
        if (workspaceType && ["blocked", "unknown", "unresolved"].includes(workspaceType?.status) && workspaceType.reason) {
          return { file: null, reason: workspaceType.reason };
        }
      }
      return { file: null, reason: local ? "unresolved-local-module" : "external-module" };
    }
    if (!resolution.target) return { file: null, reason: "unresolved-or-ambiguous-module" };
    return { file: resolution.target };
  }

  resolveExport(module: SourceModule | null, name: string, seen?: Set<string>): ExportResolution {
    return resolveExport(module, name, (file) => this.loader.load(file),
      (importer, specifier, kind) => this.resolveSpecifier(importer, specifier, kind), seen);
  }

  resolveExportFrom(module: SourceModule, name: string, importNode: ImportedName): ExportResolution {
    const resolution = this.resolveSpecifier(module.file, importNode.from);
    if (resolution.file === null) return { status: "unknown", reason: resolution.reason };
    return this.resolveExport(this.loader.load(resolution.file), name);
  }

  locationForDeclaration(file: string, declaration: ts.Node): { file: string; line: number; column: number; } {
    const module = this.loader.load(file);
    if (!module) throw new Error(`Source file unavailable: ${file}`);
    return sourceLocation(module.sourceFile, declaration, slash(path.relative(this.root, file)));
  }

  symbolId(owner: string, file: string, name: string): string {
    return `${owner}::${slash(path.relative(this.root, file))}#${name}`;
  }

  boundary(file: string, nodeId: string): BoundaryNode | null {
    const node = this.nodeForFile(file);
    if (!node) return null;
    const relative = slash(path.relative(this.root, file));
    return boundaryForOwner(node.owner, nodeId, this.references, relative);
  }

  nodeForFile(file: string): BoundaryNode {
    return nodeForFile(file, this.root, this.references);
  }

  portDirection(file: string): Direction | null {
    return this.direction(file, PORT_NODE, PORT_IN_NODE, PORT_OUT_NODE);
  }

  adapterDirection(file: string): Direction | null {
    return this.direction(file, "feature.adapters-dir", ADAPTER_IN_NODE, ADAPTER_OUT_NODE);
  }

  hasDirectionalPorts(owner: string): boolean {
    return Boolean(boundaryForOwner(owner, PORT_OUT_NODE, this.references));
  }

  direction(file: string, parentNodeId: string, inNodeId: string, outNodeId: string): Direction | null {
    if (!this.boundary(file, parentNodeId)) return null;
    if (this.boundary(file, inNodeId)) return "in";
    if (this.boundary(file, outNodeId)) return "out";
    return null;
  }

  isWithinBoundary(file: string, nodeId: string): boolean {
    const boundary = this.boundary(file, nodeId);
    return Boolean(boundary && within(slash(path.relative(this.root, file)), boundary.path));
  }

  loadFile(file: string): ModuleRecords | null {
    const module = this.loader.load(file);
    return module && moduleRecords(module);
  }

  resolvedModule(file: string): ModuleRecords {
    const module = this.loadFile(file);
    if (!module) throw new Error(`Resolved module unavailable: ${file}`);
    return module;
  }

  isPortTarget(file: string, declaration: ts.Node, expectedOwner: string): { isPort: boolean; owner: string; unresolved?: boolean; expected?: boolean; direction?: Direction | null } {
    const node = nodeForFile(file, this.root, this.references);
    const boundary = node && boundaryForOwner(node.owner, PORT_NODE, this.references);
    const relative = slash(path.relative(this.root, file));
    if (!node || !boundary || !within(relative, boundary.path)) {
      return { isPort: false, owner: node?.owner ?? null };
    }
    const status = portDeclaration(declaration, (indexedAccess) => this.indexedAccessOperation(file, indexedAccess),
      (type) => [...this.pickedMembers(file, type).values()]);
    if (status !== true) return { isPort: false, owner: node.owner, unresolved: status === null };
    return { isPort: true, owner: boundary.owner, expected: boundary.owner === expectedOwner,
      direction: this.portDirection(file) };
  }

  resolveTypeOrigin(module: SourceModule, typeName: ts.Node, { allowTypeArguments = false } = {}): ExportResolution {
    if (!allowTypeArguments && ts.isTypeReferenceNode(typeName) && typeName.typeArguments?.length) {
      return { status: "unknown", reason: "unsupported-indexed-access-target" };
    }
    const nameNode = ts.isTypeReferenceNode(typeName) ? typeName.typeName : typeName;
    const parts = typeNameParts(nameNode);
    if (!parts || parts.length > 2) return { status: "unknown", reason: "unsupported-indexed-access-target" };
    const records = moduleRecords(module);
    if (parts.length === 2) {
      const imported = records.imports.get(parts[0]);
      if (!imported?.namespace) return { status: "unknown", reason: "unresolved-qualified-type" };
      return this.resolveExportFrom(module, parts[1], imported);
    }
    const name = parts[0];
    const imported = records.imports.get(name);
    if (imported) return this.resolveExportFrom(module, imported.name, imported);
    const local = records.declarations.get(name);
    if (local) return { status: "resolved", file: module.file, name, declaration: local.declaration, kind: local.kind };
    return { status: "unknown", reason: `unresolved-type:${name}` };
  }

  indexedAccessOperation(file: string, indexedAccess: ts.IndexedAccessTypeNode, seen = new Set<string>(), substitutions: Substitutions = new Map(), seenParameters = new Set<ts.TypeParameterDeclaration>()): boolean | null {
    if (!ts.isIndexedAccessTypeNode(indexedAccess) || !ts.isLiteralTypeNode(indexedAccess.indexType) ||
        !ts.isStringLiteral(indexedAccess.indexType.literal)) return null;
    return this.indexedAccessObjectMember(file, indexedAccess.objectType, indexedAccess.indexType.literal.text, seen, substitutions, seenParameters);
  }

  pickSelection(file: string, type: ts.TypeNode): { base: ts.TypeNode; keys: readonly string[] | null } | null {
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName) || type.typeName.text !== "Pick" ||
        type.typeArguments?.length !== 2 || lexicalTypeParameter(type, "Pick") || lexicalTypeAlias(type, "Pick")) return null;
    const records = this.loadFile(file);
    if (!records || records.declarations.has("Pick") || records.imports.has("Pick")) return null;
    const [base, keys] = type.typeArguments;
    const candidates = ts.isUnionTypeNode(keys) ? keys.types : [keys];
    const names = candidates.map((key) => ts.isLiteralTypeNode(key) && ts.isStringLiteral(key.literal) ? key.literal.text : null);
    return { base, keys: names.every((name) => name !== null) ? names : null };
  }

  pickedMembers(file: string, type: ts.TypeNode): ReadonlyMap<string, boolean | null> {
    const selection = this.pickSelection(file, type);
    return new Map(selection?.keys?.map((key) =>
      [key, this.indexedAccessObjectMember(file, selection.base, key, new Set())]));
  }

  portMemberStatus(file: string, declaration: ts.Node, name: string): boolean | null {
    if (ts.isTypeAliasDeclaration(declaration) || ts.isParenthesizedTypeNode(declaration)) {
      return this.portMemberStatus(file, declaration.type, name);
    }
    if (ts.isIntersectionTypeNode(declaration)) {
      const statuses = declaration.types.map((part) => this.portMemberStatus(file, part, name));
      return statuses.includes(true) ? true : statuses.includes(null) ? null : false;
    }
    const selection = ts.isTypeNode(declaration) && this.pickSelection(file, declaration);
    if (selection) {
      if (!selection.keys) return null;
      return selection.keys.includes(name) && this.indexedAccessObjectMember(file, selection.base, name, new Set());
    }
    if (!ts.isInterfaceDeclaration(declaration) && !ts.isTypeLiteralNode(declaration)) return null;
    const members = declaration.members.filter((member) => member.name && staticName(member.name) === name);
    if (members.length !== 1) return members.length === 0 ? false : null;
    const member = members[0];
    if (ts.isMethodSignature(member)) return true;
    if (ts.isPropertySignature(member) && member.type) return this.callableTypeStatus(file, member.type);
    return false;
  }

  indexedAccessObjectMember(file: string, objectType: ts.TypeNode, selectedName: string, seen: Set<string>, substitutions: Substitutions = new Map(), seenParameters = new Set<ts.TypeParameterDeclaration>()): boolean | null {
    if (ts.isParenthesizedTypeNode(objectType)) {
      return this.indexedAccessObjectMember(file, objectType.type, selectedName, seen, substitutions, seenParameters);
    }
    if (ts.isTypeLiteralNode(objectType)) return this.indexedAccessMember(file, objectType, selectedName, seen, substitutions, seenParameters);
    if (ts.isIntersectionTypeNode(objectType)) {
      const statuses = objectType.types.map((part) => this.indexedAccessObjectMember(file, part, selectedName, seen, substitutions, seenParameters));
      return statuses.some((status) => status === true) ? true : statuses.every((status) => status === false) ? false : null;
    }
    if (!ts.isTypeReferenceNode(objectType)) return null;
    const selection = this.pickSelection(file, objectType);
    if (selection) {
      if (!selection.keys) return null;
      if (!selection.keys.includes(selectedName)) return false;
      return this.indexedAccessObjectMember(file, selection.base, selectedName, seen, substitutions, seenParameters);
    }
    if (ts.isIdentifier(objectType.typeName)) {
      const parameter = lexicalTypeParameter(objectType, objectType.typeName.text);
      if (parameter) {
        const substitution = substitutions.get(parameter);
        if (!substitution || seenParameters.has(parameter)) return null;
        const nextParameters = new Set(seenParameters).add(parameter);
        return this.indexedAccessObjectMember(substitution.file, substitution.type, selectedName, seen, substitutions, nextParameters);
      }
    }
    const module = this.loadFile(file);
    if (!module) return null;
    const origin = this.resolveTypeOrigin(module, objectType, { allowTypeArguments: true });
    if (origin.status !== "resolved") return null;
    const resolvedSubstitutions = new Map(substitutions);
    for (const [index, parameter] of ((origin.declaration as ts.Node & { typeParameters?: readonly ts.TypeParameterDeclaration[] }).typeParameters ?? []).entries()) {
      const argument = objectType.typeArguments?.[index];
      if (ts.isIdentifier(parameter.name) && argument) {
        resolvedSubstitutions.set(parameter, { file: module.file, type: argument });
      }
    }
    return this.indexedAccessDeclarationMember(origin.file, origin.declaration, selectedName, seen, resolvedSubstitutions, seenParameters);
  }

  indexedAccessDeclarationMember(file: string, declaration: ts.Node & { name?: { text?: string } }, selectedName: string, seen: Set<string>, substitutions: Substitutions, seenParameters: Set<ts.TypeParameterDeclaration>): boolean | null {
    if (!declaration) return null;
    const marker = `indexed:${file}#${declaration?.name?.text ?? declaration?.pos}[${selectedName}]`;
    if (seen.has(marker)) return null;
    const next = new Set(seen).add(marker);
    if (ts.isTypeAliasDeclaration(declaration)) {
      const type = declaration.type;
      return this.indexedAccessObjectMember(file, type, selectedName, next, substitutions, seenParameters);
    }
    if (ts.isInterfaceDeclaration(declaration) || ts.isTypeLiteralNode(declaration)) {
      return this.indexedAccessMember(file, declaration, selectedName, next, substitutions, seenParameters);
    }
    return null;
  }

  indexedAccessMember(file: string, objectType: ts.InterfaceDeclaration | ts.TypeLiteralNode, selectedName: string, seen: Set<string>, substitutions: Substitutions, seenParameters: Set<ts.TypeParameterDeclaration>): boolean | null {
    let unresolvedMemberName = false;
    let member;
    for (const entry of objectType.members) {
      const name = entry.name;
      if (!name) continue;
      if ((ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === selectedName) {
        member ??= entry;
        continue;
      }
      if (ts.isComputedPropertyName(name)) {
        if (ts.isStringLiteralLike(name.expression)) {
          if (name.expression.text === selectedName) member ??= entry;
        } else unresolvedMemberName = true;
      } else if (ts.isNumericLiteral(name)) {
        unresolvedMemberName = true;
      }
    }
    if (unresolvedMemberName) return null;
    if (!member) {
      const signatures = objectType.members.filter(ts.isIndexSignatureDeclaration);
      if (!signatures.length) return ts.isInterfaceDeclaration(objectType) && objectType.heritageClauses?.length ? null : false;
      const matching = [];
      let unsupported = false;
      for (const signature of signatures) {
        const parameterType = signature.parameters[0]?.type;
        if (parameterType?.kind === ts.SyntaxKind.StringKeyword) {
          matching.push(signature);
        } else {
          unsupported = true;
        }
      }
      if (unsupported) return null;
      if (!matching.length) return null;
      const statuses = matching.map((signature) => signature.type
        ? this.callableTypeStatus(file, signature.type, seen, substitutions, seenParameters)
        : null);
      return statuses.every((status) => status === true) ? true
        : statuses.every((status) => status === false) ? false
          : null;
    }
    if (ts.isMethodSignature(member) || ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member)) return true;
    if (!ts.isPropertySignature(member) || !member.type) return null;
    return this.callableTypeStatus(file, member.type, seen, substitutions, seenParameters);
  }

  callableTypeStatus(file: string, type: ts.TypeNode, seen = new Set<string>(), substitutions: Substitutions = new Map(), seenParameters = new Set<ts.TypeParameterDeclaration>()): boolean | null {
    if (ts.isFunctionTypeNode(type)) return true;
    if (ts.isParenthesizedTypeNode(type)) return this.callableTypeStatus(file, type.type, seen, substitutions, seenParameters);
    if (ts.isIndexedAccessTypeNode(type)) return this.indexedAccessOperation(file, type, seen, substitutions, seenParameters);
    if (ts.isUnionTypeNode(type)) {
      const members = type.types.map((member) => this.callableTypeStatus(file, member, seen, substitutions, seenParameters));
      if (members.every((status) => status === false)) return false;
      return null;
    }
    if (ts.isTypeLiteralNode(type)) {
      return type.members.some((member) => ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member));
    }
    if (!ts.isTypeReferenceNode(type)) {
      if ([ts.SyntaxKind.AnyKeyword, ts.SyntaxKind.UnknownKeyword].includes(type.kind)) return null;
      if ([ts.SyntaxKind.StringKeyword, ts.SyntaxKind.NumberKeyword, ts.SyntaxKind.BooleanKeyword,
        ts.SyntaxKind.BigIntKeyword, ts.SyntaxKind.SymbolKeyword, ts.SyntaxKind.ObjectKeyword, ts.SyntaxKind.VoidKeyword,
        ts.SyntaxKind.UndefinedKeyword, ts.SyntaxKind.NullKeyword, ts.SyntaxKind.NeverKeyword].includes(type.kind) ||
        ts.isLiteralTypeNode(type) || ts.isArrayTypeNode(type) || ts.isTupleTypeNode(type)) return false;
      return null;
    }
    if (ts.isIdentifier(type.typeName)) {
      const parameter = lexicalTypeParameter(type, type.typeName.text);
      if (parameter) {
        const substitution = substitutions.get(parameter);
        if (!substitution || seenParameters.has(parameter)) return null;
        const nextParameters = new Set(seenParameters).add(parameter);
        return this.callableTypeStatus(substitution.file, substitution.type, seen, substitutions, nextParameters);
      }
    }
    const module = this.loadFile(file);
    if (!module) return null;
    const origin = this.resolveTypeOrigin(module, type);
    if (origin.status !== "resolved") return null;
    const marker = `callable:${origin.file}#${origin.name}`;
    if (seen.has(marker)) return null;
    const next = new Set(seen).add(marker);
    const declaration = origin.declaration;
    if (ts.isTypeAliasDeclaration(declaration)) return this.callableTypeStatus(origin.file, declaration.type, next, substitutions, seenParameters);
    if (ts.isInterfaceDeclaration(declaration)) {
      if (declaration.members.some((member) => ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member))) return true;
      return declaration.heritageClauses?.length ? null : false;
    }
    return null;
  }

  computedType(module: SourceModule, node: ts.Node, seen = new Set<string>()): ComputedType | null {
    if (isZodTypeComputation(module, node)) {
      const snapshot = this.semanticPortTypes?.files[module.file];
      if (!snapshot) return semanticView({ reason: "unavailable-semantic-project" });
      if (snapshot.sourceDigest !== semanticDigest(module.contents)) return semanticView({ reason: "semantic-source-mismatch" });
      return semanticView(snapshot.types[String(node.getStart(module.sourceFile))] ?? { reason: "unavailable-semantic-type" });
    }
    if (ts.isIndexedAccessTypeNode(node)) {
      const base = this.computedType(module, node.objectType, seen);
      if (!base) return null;
      const key = semanticIndex(node.indexType);
      return { ...base, fact: key ? selectSemanticMember(base.fact, base.definitions, key) : { reason: "unresolved-semantic-index" } };
    }
    if (!ts.isTypeReferenceNode(node) || node.typeArguments?.length) return null;
    const origin = this.resolveTypeOrigin(module, node);
    if (origin.status !== "resolved" || !ts.isTypeAliasDeclaration(origin.declaration)) return null;
    const key = `${origin.file}#${origin.name}`;
    if (seen.has(key)) return null;
    const definition = this.loadFile(origin.file);
    return definition ? this.computedType(definition, origin.declaration.type, new Set(seen).add(key)) : null;
  }

  semanticPortOrigins(fact: SemanticTypeFact, expectedOwner: string, unknown: (reason: string) => void): ExportResolution[] {
    const origins: ExportResolution[] = [];
    for (const candidate of fact.declarations ?? []) {
      if (!this.isWithinBoundary(candidate.file, PORT_NODE)) continue;
      const module = this.loadFile(candidate.file);
      const declaration = module?.declarations.get(candidate.name);
      if (!module || !declaration || candidate.sourceDigest !== semanticDigest(module.contents) ||
        candidate.start !== declaration.declaration.getStart(module.sourceFile)) {
        unknown("semantic-port-declaration-mismatch");
        continue;
      }
      if (this.isPortTarget(module.file, declaration.declaration, expectedOwner).isPort) {
        origins.push({ ...declaration, status: "resolved", file: module.file });
      }
    }
    return origins;
  }

  collectTypeTargets(module: SourceModule, typeNodes: readonly ts.Node[], expectedOwner: string, { mode = "broad" } = {}): { targets: TypeTarget[]; unresolved: string | null } {
    const targets: TypeTarget[] = [];
    let unresolved: string | null = null;
    const seen = new Set();
    const activeTypeParameters = new Set();
    const adapterMode = mode === "adapter";
    const markUnknown = (reason: string) => { unresolved ??= reason; };
    const visitOrigin = (origin: ExportResolution, typeArguments?: readonly ts.TypeNode[]) => {
      // An external generic applied to a value's type can compute a local port
      // or a data type. Its result has not been established by module resolution.
      if (origin.status === "unknown" && origin.reason === "external-module" && typeArguments?.some(ts.isTypeQueryNode)) {
        markUnknown("unresolved-external-type-query");
        return;
      }
      if (origin.status !== "resolved") {
        this.recordTypeTarget(origin, expectedOwner, targets, markUnknown);
        return;
      }
      this.recordTypeTarget(origin, expectedOwner, targets, markUnknown);
      const marker = `${origin.file}#${origin.name}`;
      if (seen.has(marker)) return;
      seen.add(marker);
      const declaration = origin.declaration;
      const port = declaration && this.isPortTarget(origin.file, declaration, expectedOwner);
      if (!declaration || port.isPort && (mode !== "public-signature" || port.direction === "out")) return;
      const originModule = this.loader.load(origin.file);
      if (!originModule) {
        markUnknown("source-file-unavailable");
        return;
      }
      if (ts.isTypeAliasDeclaration(declaration)) {
        visit(declaration.type, originModule);
      } else if (ts.isInterfaceDeclaration(declaration)) {
        for (const heritage of declaration.heritageClauses ?? []) {
          for (const type of heritage.types) visit(type, originModule);
        }
        if (!adapterMode) {
          for (const member of declaration.members) {
            if (mode === "public-signature") visit(member, originModule);
            else if ((ts.isMethodSignature(member) || ts.isPropertySignature(member) || ts.isCallSignatureDeclaration(member) ||
                ts.isConstructSignatureDeclaration(member) || ts.isIndexSignatureDeclaration(member)) && member.type) visit(member.type, originModule);
          }
        }
      }
    };
    const visitAdapterNode = (node: ts.Node, currentModule: SourceModule): boolean => {
      if (!adapterMode) return false;
      if (ts.isIntersectionTypeNode(node)) {
        for (const part of node.types) visit(part, currentModule);
        return true;
      }
      if (ts.isFunctionTypeNode(node) || ts.isParenthesizedTypeNode(node)) {
        visit(ts.isFunctionTypeNode(node) ? node.type : node.type, currentModule);
        return true;
      }
      if (ts.isTypeLiteralNode(node) || node.kind === ts.SyntaxKind.BooleanKeyword || node.kind === ts.SyntaxKind.VoidKeyword ||
        node.kind === ts.SyntaxKind.StringKeyword || node.kind === ts.SyntaxKind.NumberKeyword || node.kind === ts.SyntaxKind.BigIntKeyword ||
        node.kind === ts.SyntaxKind.SymbolKeyword || node.kind === ts.SyntaxKind.UndefinedKeyword) return true;
      if (ts.isTypeNode(node) && !ts.isImportTypeNode(node) && !ts.isTypeReferenceNode(node) &&
        !ts.isExpressionWithTypeArguments(node)) {
        markUnknown("unsupported-adapter-type-wrapper");
        return true;
      }
      return false;
    };
    const visitImportType = (node: ts.ImportTypeNode, currentModule: SourceModule) => {
      const argument = node.argument;
      const parts = node.qualifier && typeNameParts(node.qualifier);
      if (!ts.isLiteralTypeNode(argument) || !ts.isStringLiteral(argument.literal) || !parts || parts.length !== 1) {
        markUnknown("unsupported-import-type");
        return;
      }
      const resolution = this.resolveSpecifier(currentModule.file, argument.literal.text);
      if (resolution.file === null) {
        visitOrigin({ status: "unknown", reason: resolution.reason }, node.typeArguments);
        return;
      }
      const origin = this.resolveExport(this.loader.load(resolution.file), parts[0]);
      visitOrigin(origin, node.typeArguments);
    };
    const visitTypeReference = (node: ts.TypeReferenceNode | ts.ExpressionWithTypeArguments, currentModule: SourceModule) => {
      // A directly declared generic port owns the binding. Its arguments describe
      // the data it accepts or returns, not additional adapter implementations.
      if (adapterMode && ts.isTypeReferenceNode(node) && node.typeArguments?.length &&
          !(ts.isIdentifier(node.typeName) && lexicalTypeParameter(node, node.typeName.text))) {
        const origin = this.resolveTypeOrigin(currentModule, node, { allowTypeArguments: true });
        if (origin.status === "resolved" && this.isPortTarget(origin.file, origin.declaration, expectedOwner).isPort) {
          visitOrigin(origin);
          return;
        }
      }
      for (const argument of node.typeArguments ?? []) visit(argument, currentModule);
      const parts = typeNameParts(ts.isTypeReferenceNode(node) ? node.typeName : node.expression);
      const supportedPromise = parts?.length === 1 && parts[0] === "Promise" &&
        !moduleRecords(currentModule).imports.has("Promise") && !moduleRecords(currentModule).declarations.has("Promise");
      if (adapterMode && node.typeArguments?.length && !supportedPromise) {
        markUnknown("unsupported-adapter-type-wrapper");
        return;
      }
      if (!parts || parts.length > 2) {
        markUnknown("unsupported-type-reference");
        return;
      }
      const records = moduleRecords(currentModule);
      if (parts.length === 2) {
        const imported = records.imports.get(parts[0]);
        if (!imported?.namespace) {
          markUnknown("unresolved-qualified-type");
          return;
        }
        const origin = this.resolveExportFrom(currentModule, parts[1], imported);
        visitOrigin(origin, node.typeArguments);
        return;
      }
      const name = parts[0];
      const typeParameter = lexicalTypeParameter(node, name);
      if (typeParameter) {
        if (typeParameter.constraint) {
          if (activeTypeParameters.has(typeParameter)) {
            markUnknown("recursive-type-parameter-constraint");
            return;
          }
          activeTypeParameters.add(typeParameter);
          try {
            visit(typeParameter.constraint, currentModule);
          } finally {
            activeTypeParameters.delete(typeParameter);
          }
        }
        return;
      }
      const imported = records.imports.get(name);
      if (imported) {
        const origin = this.resolveExportFrom(currentModule, imported.name, imported);
        visitOrigin(origin, node.typeArguments);
        return;
      }
      const local = records.declarations.get(name);
      if (local) {
        const origin: ExportResolution = { status: "resolved", file: currentModule.file, name, declaration: local.declaration, kind: local.kind };
        visitOrigin(origin);
        return;
      }
      const lexical = lexicalTypeAlias(node, name);
      if (lexical) {
        const marker = `${currentModule.file}#lexical-type:${lexical.getStart(currentModule.sourceFile)}:${name}`;
        if (!seen.has(marker)) {
          seen.add(marker);
          visit(lexical.type, currentModule);
        }
        return;
      }
      const typedef = records.typedefs.get(name);
      if (typedef) {
        const marker = `${currentModule.file}#typedef:${name}`;
        if (!seen.has(marker)) {
          seen.add(marker);
          visit(typedef, currentModule);
        }
        return;
      }
      if (!BUILTIN_TYPES.has(name)) markUnknown(`unresolved-type:${name}`);
    };
    const visit = (node: ts.Node, currentModule: SourceModule = module) => {
      if (isZodTypeComputation(currentModule, node) || ts.isIndexedAccessTypeNode(node)) {
        const computed = this.computedType(currentModule, node);
        if (computed) {
          visitSemanticType(computed, expectedOwner, adapterMode, markUnknown,
            this.semanticPortOrigins.bind(this), visitOrigin);
          return;
        }
      }
      if (visitAdapterNode(node, currentModule)) return;
      if (ts.isImportTypeNode(node)) {
        visitImportType(node, currentModule);
        return;
      }
      if (ts.isTypeReferenceNode(node) || ts.isExpressionWithTypeArguments(node)) {
        visitTypeReference(node, currentModule);
        return;
      }
      if (adapterMode && ts.isTypeNode(node)) {
        markUnknown("unsupported-adapter-type-wrapper");
        return;
      }
      ts.forEachChild(node, (child) => visit(child, currentModule));
    };
    for (const typeNode of typeNodes) visit(typeNode, module);
    return { targets, unresolved };
  }

  recordTypeTarget(origin: ExportResolution, expectedOwner: string, targets: TypeTarget[], unknown: (reason: string) => void): void {
    if (origin.status === "unknown" && origin.reason === "external-module") return;
    if (origin.status !== "resolved") {
      unknown(origin.reason ?? "unresolved-port-type");
      return;
    }
    const checked = this.isPortTarget(origin.file, origin.declaration, expectedOwner);
    if (checked.unresolved) unknown("unresolved-indexed-port-operation");
    const name = declarationName(origin.declaration) ?? origin.name;
    const node = nodeForFile(origin.file, this.root, this.references);
    const responsibility = checked.direction === "in" ? "inbound-port" : "outbound-port";
    const symbol = checked.isPort
      ? this.addSymbol(node?.owner ?? expectedOwner, origin.file, name, responsibility, origin.declaration, checked.direction)
      : null;
    targets.push({ symbol, file: origin.file, name, owner: checked.owner, direction: checked.direction,
      isPort: checked.isPort, sameOwner: checked.owner === expectedOwner });
    if (checked.isPort && symbol) {
      const location = symbol.location;
      this.addRelation("declaration", symbol.id, symbol.id, location, "named-export-in-ports");
    }
  }
}
