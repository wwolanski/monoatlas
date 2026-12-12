import path from "node:path";

import ts from "typescript";

import { normalizeRepositoryTarget } from "#src/features/repository/infrastructure/adapters/out/inspect-path.js";
import {
  isConfiguredAliasSpecifier,
  resolveModuleSpecifier,
} from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import { createSourceLoader, sourceLocation } from "#src/features/repository/infrastructure/adapters/out/port-adapter/ast.js";
import { moduleRecords, resolveExport } from "#src/features/repository/infrastructure/adapters/out/port-adapter/modules.js";

const PORT_NODE = "feature.ports-dir";
const PORT_IN_NODE = "feature.ports-in-dir";
const PORT_OUT_NODE = "feature.ports-out-dir";
const ADAPTER_IN_NODE = "feature.adapters-in-dir";
const ADAPTER_OUT_NODE = "feature.adapters-out-dir";
const BUILTIN_TYPES = new Set([
  "AbortSignal", "any", "bigint", "boolean", "never", "number", "object", "string", "symbol", "unknown", "void",
  "Array", "AsyncIterable", "Date", "Error", "Function", "Map", "Promise", "ReadonlyArray", "ReadonlyMap", "ReadonlySet", "Record", "Set",
  "Uint8Array",
  "Partial", "Pick", "Omit", "Required", "Readonly", "Exclude", "Extract", "NonNullable", "Parameters", "ReturnType",
]);

const slash = (value) => value.replaceAll(path.sep, "/");
const within = (file, boundary) => file === boundary || file.startsWith(`${boundary}/`);

function lexicalTypeParameter(node, name) {
  for (let current = node.parent, child = node; current; child = current, current = current.parent) {
    if (ts.isMappedTypeNode(current) && child !== current.typeParameter && current.typeParameter.name.text === name) {
      return current.typeParameter;
    }
    const parameter = current.typeParameters?.find((candidate) =>
      ts.isIdentifier(candidate.name) && candidate.name.text === name);
    if (parameter) return parameter;
  }
  return null;
}

function normalizeReferences(references) {
  if (!references) return [];
  return Array.isArray(references) ? references : [references];
}

function referenceNodes(references) {
  return normalizeReferences(references).flatMap((reference) => reference?.nodes ?? []);
}

function nodeForFile(filename, root, references) {
  const relative = slash(path.relative(root, filename));
  return referenceNodes(references)
    .filter((node) => typeof node.path === "string" && within(relative, node.path))
    .sort((left, right) => right.path.length - left.path.length)[0] ?? null;
}

function boundaryForOwner(owner, nodeId, references, file) {
  return referenceNodes(references).find((node) => node.owner === owner && node.nodeId === nodeId &&
    (file === undefined || within(file, node.path))) ?? null;
}

function absolutePath(root, filename) {
  return path.normalize(normalizeRepositoryTarget(root, path.isAbsolute(filename) ? filename : path.resolve(root, filename)));
}

function typeNameParts(node) {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isQualifiedName(node) || ts.isPropertyAccessExpression(node)) {
    const left = typeNameParts(ts.isQualifiedName(node) ? node.left : node.expression);
    const right = ts.isQualifiedName(node) ? node.right : node.name;
    return left ? [...left, right.text] : null;
  }
  return null;
}

export function declarationTypeNodes(declaration, module) {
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
      if ([ts.SyntaxKind.JSDocTypeTag, ts.SyntaxKind.JSDocSatisfiesTag].includes(tag.kind) && tag.typeExpression?.type) {
        found.push(tag.typeExpression.type);
      } else if (tag.kind === ts.SyntaxKind.JSDocReturnTag && tag.typeExpression?.type) {
        found.push(tag.typeExpression.type);
      }
    }
  }
  if (ts.isFunctionDeclaration(declaration)) {
    for (const tag of ts.getJSDocTags(declaration)) {
      if ([ts.SyntaxKind.JSDocTypeTag, ts.SyntaxKind.JSDocSatisfiesTag, ts.SyntaxKind.JSDocReturnTag].includes(tag.kind) && tag.typeExpression?.type) {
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

function portDeclaration(declaration, indexedAccessOperation) {
  if (!declaration) return false;
  let unresolved = false;
  const operation = (member) => {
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
  const operationBearingType = (type) => ts.isFunctionTypeNode(type) ||
    ts.isTypeLiteralNode(type) && type.members.some(operation) ||
    ts.isIntersectionTypeNode(type) && type.types.some(operationBearingType);
  if (declaration.kind === ts.SyntaxKind.JSDocTypeLiteral) {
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
  if (ts.isFunctionTypeNode(type)) return true;
  if (ts.isTypeLiteralNode(type)) return type.members.some(operation) || (unresolved ? null : false);
  if (ts.isIntersectionTypeNode(type)) {
    return (declaration.typeParameters?.length ?? 0) === 0 &&
      (operationBearingType(type) || (unresolved ? null : false));
  }
  return false;
}

function declarationName(declaration) {
  if (declaration.name && ts.isIdentifier(declaration.name)) return declaration.name.text;
  if (ts.isVariableDeclaration(declaration)) return null;
  return null;
}

export class PortAdapterFactCollector {
  constructor({ root, settings, references, files, sources, resolveTypeSpecifier }) {
    this.root = path.resolve(root ?? settings?.root ?? process.cwd());
    this.settings = settings ?? {};
    this.references = references;
    this.resolveTypeSpecifier = resolveTypeSpecifier;
    this.files = [...new Set((files ?? []).map((file) => absolutePath(this.root, file)))];
    this.loader = createSourceLoader({ root: this.root, sources });
    this.symbols = new Map();
    this.relations = [];
    this.bindings = [];
    this.compositionEntries = [];
    this.adapterPoints = [];
    this.unknown = [];
    this.relationKeys = new Set();
    this.unknownKeys = new Set();
  }

  location(file, node) {
    const relative = slash(path.relative(this.root, file));
    const module = this.loader.load(file);
    return sourceLocation(module.sourceFile, node, relative);
  }

  addUnknown(file, node, reason, extra = {}) {
    const location = node ? this.location(file, node) : { file: slash(path.relative(this.root, file)), line: 1, column: 1 };
    const key = `${location.file}:${location.line}:${location.column}:${reason}`;
    if (this.unknownKeys.has(key)) return;
    this.unknownKeys.add(key);
    this.unknown.push({ ...location, reason, ...extra });
  }

  addSymbol(owner, file, name, responsibility, declaration, direction = null) {
    const relative = slash(path.relative(this.root, file));
    const id = `${owner}::${relative}#${name}`;
    const module = this.loader.load(file);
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

  addRelation(kind, source, target, location, provenance) {
    const key = `${kind}:${source}:${target}:${location.file}:${location.line}:${provenance}`;
    if (this.relationKeys.has(key)) return;
    this.relationKeys.add(key);
    this.relations.push({ kind, source, target, location, provenance, recognition: "recognized" });
  }

  resolveSpecifier(importerPath, specifier, kind = /\.d\.[cm]?ts$/i.test(importerPath) ? "type" : "value") {
    const resolution = resolveModuleSpecifier({
      importerPath,
      specifier,
      kind,
      settings: this.settings,
      cwd: this.root,
      resolverContext: this.settings?.resolverContext,
    });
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
        if (["blocked", "unknown", "unresolved"].includes(workspaceType?.status) && workspaceType.reason) {
          return { file: null, reason: workspaceType.reason };
        }
      }
      return { file: null, reason: local ? "unresolved-local-module" : "external-module" };
    }
    if (!resolution.target) return { file: null, reason: "unresolved-or-ambiguous-module" };
    return { file: resolution.target };
  }

  resolveExport(module, name, seen) {
    return resolveExport(module, name, (file) => this.loader.load(file),
      (importer, specifier, kind) => this.resolveSpecifier(importer, specifier, kind), seen);
  }

  resolveExportFrom(module, name, importNode) {
    const resolution = this.resolveSpecifier(module.file, importNode.from);
    if (!resolution.file) return { status: "unknown", reason: resolution.reason };
    return this.resolveExport(this.loader.load(resolution.file), name);
  }

  locationForDeclaration(file, declaration) {
    const module = this.loader.load(file);
    return sourceLocation(module.sourceFile, declaration, slash(path.relative(this.root, file)));
  }

  symbolId(owner, file, name) {
    return `${owner}::${slash(path.relative(this.root, file))}#${name}`;
  }

  boundary(file, nodeId) {
    const node = this.nodeForFile(file);
    if (!node) return null;
    const relative = slash(path.relative(this.root, file));
    return boundaryForOwner(node.owner, nodeId, this.references, relative);
  }

  nodeForFile(file) {
    return nodeForFile(file, this.root, this.references);
  }

  portDirection(file) {
    return this.direction(file, PORT_NODE, PORT_IN_NODE, PORT_OUT_NODE);
  }

  adapterDirection(file) {
    return this.direction(file, "feature.adapters-dir", ADAPTER_IN_NODE, ADAPTER_OUT_NODE);
  }

  hasDirectionalPorts(owner) {
    return Boolean(boundaryForOwner(owner, PORT_OUT_NODE, this.references));
  }

  direction(file, parentNodeId, inNodeId, outNodeId) {
    if (!this.boundary(file, parentNodeId)) return null;
    if (this.boundary(file, inNodeId)) return "in";
    if (this.boundary(file, outNodeId)) return "out";
    return null;
  }

  isWithinBoundary(file, nodeId) {
    const boundary = this.boundary(file, nodeId);
    return Boolean(boundary && within(slash(path.relative(this.root, file)), boundary.path));
  }

  loadFile(file) {
    const module = this.loader.load(file);
    if (module) moduleRecords(module);
    return module;
  }

  isPortTarget(file, declaration, expectedOwner) {
    const node = nodeForFile(file, this.root, this.references);
    const boundary = node && boundaryForOwner(node.owner, PORT_NODE, this.references);
    const relative = slash(path.relative(this.root, file));
    if (!node || !boundary || !within(relative, boundary.path)) {
      return { isPort: false, owner: node?.owner ?? null };
    }
    const status = portDeclaration(declaration, (indexedAccess) => this.indexedAccessOperation(file, indexedAccess));
    if (status !== true) return { isPort: false, owner: node.owner, unresolved: status === null };
    return { isPort: true, owner: boundary.owner, expected: boundary.owner === expectedOwner,
      direction: this.portDirection(file) };
  }

  resolveTypeOrigin(module, typeName, { allowTypeArguments = false } = {}) {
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

  indexedAccessOperation(file, indexedAccess, seen = new Set(), substitutions = new Map(), seenParameters = new Set()) {
    if (!ts.isIndexedAccessTypeNode(indexedAccess) || !ts.isLiteralTypeNode(indexedAccess.indexType) ||
        !ts.isStringLiteral(indexedAccess.indexType.literal)) return null;
    return this.indexedAccessObjectMember(file, indexedAccess.objectType, indexedAccess.indexType.literal.text, seen, substitutions, seenParameters);
  }

  indexedAccessObjectMember(file, objectType, selectedName, seen, substitutions = new Map(), seenParameters = new Set()) {
    if (ts.isTypeLiteralNode(objectType)) return this.indexedAccessMember(file, objectType, selectedName, seen, substitutions, seenParameters);
    if (ts.isIntersectionTypeNode(objectType)) {
      const statuses = objectType.types.map((part) => this.indexedAccessObjectMember(file, part, selectedName, seen, substitutions, seenParameters));
      return statuses.some((status) => status === true) ? true : statuses.every((status) => status === false) ? false : null;
    }
    if (!ts.isTypeReferenceNode(objectType)) return null;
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
    for (const [index, parameter] of (origin.declaration.typeParameters ?? []).entries()) {
      const argument = objectType.typeArguments?.[index];
      if (ts.isIdentifier(parameter.name) && argument) {
        resolvedSubstitutions.set(parameter, { file: module.file, type: argument });
      }
    }
    return this.indexedAccessDeclarationMember(origin.file, origin.declaration, selectedName, seen, resolvedSubstitutions, seenParameters);
  }

  indexedAccessDeclarationMember(file, declaration, selectedName, seen, substitutions, seenParameters) {
    if (!declaration) return null;
    const marker = `indexed:${file}#${declaration?.name?.text ?? declaration?.pos}[${selectedName}]`;
    if (seen.has(marker)) return null;
    const next = new Set(seen).add(marker);
    if (ts.isTypeAliasDeclaration(declaration)) {
      const type = declaration.type;
      if (ts.isTypeLiteralNode(type) || ts.isTypeReferenceNode(type) || ts.isIntersectionTypeNode(type)) {
        return this.indexedAccessObjectMember(file, type, selectedName, next, substitutions, seenParameters);
      }
      return null;
    }
    if (ts.isInterfaceDeclaration(declaration) || ts.isTypeLiteralNode(declaration)) {
      return this.indexedAccessMember(file, declaration, selectedName, next, substitutions, seenParameters);
    }
    return null;
  }

  indexedAccessMember(file, objectType, selectedName, seen, substitutions, seenParameters) {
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

  callableTypeStatus(file, type, seen = new Set(), substitutions = new Map(), seenParameters = new Set()) {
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

  collectTypeTargets(module, typeNodes, expectedOwner, { mode = "broad" } = {}) {
    const targets = [];
    let unresolved = null;
    const seen = new Set();
    const activeTypeParameters = new Set();
    const adapterMode = mode === "adapter";
    const markUnknown = (reason) => { unresolved ??= reason; };
    const visitOrigin = (origin) => {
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
            else if (member.type) visit(member.type, originModule);
          }
        }
      }
    };
    const visit = (node, currentModule = module) => {
      if (adapterMode) {
        if (ts.isIntersectionTypeNode(node)) {
          for (const part of node.types) visit(part, currentModule);
          return;
        }
        if (ts.isFunctionTypeNode(node)) {
          visit(node.type, currentModule);
          return;
        }
        if (ts.isParenthesizedTypeNode(node)) {
          visit(node.type, currentModule);
          return;
        }
        if (ts.isTypeLiteralNode(node)) return;
        if (ts.isTypeNode(node) && !ts.isImportTypeNode(node) && !ts.isTypeReferenceNode(node) &&
          !ts.isExpressionWithTypeArguments(node)) {
          markUnknown("unsupported-adapter-type-wrapper");
          return;
        }
      }
      if (ts.isImportTypeNode(node)) {
        const argument = node.argument;
        const parts = node.qualifier && typeNameParts(node.qualifier);
        if (!ts.isLiteralTypeNode(argument) || !ts.isStringLiteral(argument.literal) || !parts || parts.length !== 1) {
          markUnknown("unsupported-import-type");
          return;
        }
        const resolution = this.resolveSpecifier(currentModule.file, argument.literal.text);
        if (!resolution.file) {
          if (resolution.reason !== "external-module") markUnknown(resolution.reason);
          return;
        }
        const origin = this.resolveExport(this.loader.load(resolution.file), parts[0]);
        visitOrigin(origin);
        return;
      }
      if (ts.isTypeReferenceNode(node) || ts.isExpressionWithTypeArguments(node)) {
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
          visitOrigin(origin);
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
          visitOrigin(origin);
          return;
        }
        const local = records.declarations.get(name);
        if (local) {
          const origin = { status: "resolved", file: currentModule.file, name, declaration: local.declaration, kind: local.kind };
          visitOrigin(origin);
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

  recordTypeTarget(origin, expectedOwner, targets, unknown) {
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
