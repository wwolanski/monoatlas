import ts from "typescript";

import { staticName } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";
import type { PortAdapterFactCollector } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { CollectedSymbol, TypeTarget } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import { moduleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";
import type { ExportResolution, ModuleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";
import type { Field, Origin, Slot, Value } from "#src/features/repository/infrastructure/observation/port-adapter/port-resolution.types.js";
import { assignmentNames, bindingWritten, immutableInitializer, lexicalBinding } from "#src/features/repository/infrastructure/observation/port-adapter/value-bindings.js";

interface PortOptions { expected?: Slot; seen?: Set<string> }
type InterfaceSources = Map<ts.InterfaceDeclaration, ModuleRecords | null>;

export function enclosingFunction(node: ts.Node): ts.SignatureDeclaration | null {
  let current = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isFunctionLike(current)) return current;
    current = current.parent;
  }
  return null;
}

export const matchesPort = (port: Slot | null, expected: Slot): port is Slot => port?.portId === expected.portId && port.member === expected.member;

function intersectionComponents(type: ts.TypeNode): ts.TypeNode[] {
  while (ts.isParenthesizedTypeNode(type)) type = type.type;
  return ts.isIntersectionTypeNode(type) ? type.types.flatMap(intersectionComponents) : [type];
}

export function explicitPort(collector: PortAdapterFactCollector, module: ModuleRecords, type: ts.TypeNode | undefined, owner: string, options: PortOptions = {}): Slot | null {
  if (!type) return null;
  const { seen = new Set(), expected } = options;
  if (ts.isParenthesizedTypeNode(type)) return explicitPort(collector, module, type.type, owner, options);
  if (ts.isIntersectionTypeNode(type)) {
    // A forwarded value may provide more than one port. Match the requested slot
    // without treating the intersection as one named port in other declarations.
    if (!expected) return null;
    const parts = intersectionComponents(type);
    if (parts.some((part) => part.kind === ts.SyntaxKind.AnyKeyword || part.kind === ts.SyntaxKind.NeverKeyword)) return null;
    for (const part of parts) {
      const port = explicitPort(collector, module, part, owner, options);
      if (matchesPort(port, expected)) return port;
    }
    return null;
  }
  if (ts.isIndexedAccessTypeNode(type) && ts.isLiteralTypeNode(type.indexType) &&
      ts.isStringLiteral(type.indexType.literal) && collector.indexedAccessOperation(module.file, type) === true) {
    const port = explicitPort(collector, module, type.objectType, owner,
      expected ? { ...options, expected: { portId: expected.portId } } : options);
    return port && { ...port, member: type.indexType.literal.text };
  }
  if (ts.isImportTypeNode(type)) {
    const { targets, unresolved } = localPortTargets(collector, module, [type], owner);
    return !unresolved && targets.length === 1 ? { portId: targets[0].symbol.id } : null;
  }
  if (!ts.isTypeReferenceNode(type)) return null;
  const records = moduleRecords(module);
  if (ts.isIdentifier(type.typeName) && type.typeName.text === "Pick" && type.typeArguments?.length === 2 &&
      !records.declarations.has("Pick") && !records.imports.has("Pick")) {
    const [base, keys] = type.typeArguments;
    const members = ts.isUnionTypeNode(keys) ? keys.types : [keys];
    if (members.every((key) => ts.isLiteralTypeNode(key) && ts.isStringLiteral(key.literal))) {
      return explicitPort(collector, module, base, owner, options);
    }
    return null;
  }
  const origin = collector.resolveTypeOrigin(module, type, { allowTypeArguments: true });
  if (origin.status !== "resolved") return null;
  const checked = collector.isPortTarget(origin.file, origin.declaration, owner);
  if (checked.isPort) {
    if (checked.owner !== owner) return null;
    const port = { portId: collector.symbolId(owner, origin.file, origin.name) };
    if (!expected || matchesPort(port, expected)) return port;
    return null;
  }
  if (!ts.isTypeAliasDeclaration(origin.declaration)) return null;
  const marker = `${origin.file}#${origin.name}`;
  if (seen.has(marker)) return null;
  return explicitPort(collector, collector.resolvedModule(origin.file), origin.declaration.type, owner,
    { ...options, seen: new Set(seen).add(marker) });
}

function dependencyInterfaceSources(collector: PortAdapterFactCollector, module: ModuleRecords, declaration: ts.InterfaceDeclaration, sources: InterfaceSources = new Map(), names: Set<string> = new Set()): InterfaceSources | null {
  if (sources.has(declaration)) return sources.get(declaration) ? sources : null;
  if (declaration.typeParameters?.length || module.sourceFile.statements.some((statement) =>
    statement !== declaration && ts.isInterfaceDeclaration(statement) && statement.name.text === declaration.name.text)) return null;
  for (const member of declaration.members) {
    if (!member.name) continue;
    const name = staticName(member.name);
    if (name === null || names.has(name)) return null;
    names.add(name);
  }
  // Mark the declaration while resolving bases so cycles cannot yield partial field evidence.
  sources.set(declaration, null);
  for (const clause of declaration.heritageClauses ?? []) {
    for (const base of clause.types) {
      if (!ts.isIdentifier(base.expression) || base.typeArguments?.length) return null;
      const origin = collector.resolveTypeOrigin(module, base.expression);
      if (origin.status !== "resolved" || !origin.declaration || !ts.isInterfaceDeclaration(origin.declaration)) return null;
      const baseModule = collector.resolvedModule(origin.file);
      if (!baseModule || !dependencyInterfaceSources(collector, baseModule, origin.declaration, sources, names)) return null;
    }
  }
  sources.set(declaration, module);
  return sources;
}

export function dependencyPortFields(collector: PortAdapterFactCollector, module: ModuleRecords, typeNodes: ts.TypeNode[], owner: string, options?: PortOptions): Field[] {
  const fields = new Map<string, Field | null>();
  const seen = new Set();
  const addProperties = (currentModule: ModuleRecords, members: readonly ts.TypeElement[]) => {
    for (const member of members) {
      if (!ts.isPropertySignature(member) || !member.type) continue;
      const name = staticName(member.name);
      if (!name) continue;
      const port = explicitPort(collector, currentModule, member.type, owner, options);
      const existing = fields.get(name);
      const optional = Boolean(member.questionToken);
      if (fields.has(name) && (!existing || !port || existing.portId !== port.portId ||
          existing.member !== port.member || existing.optional !== optional)) {
        fields.set(name, null);
      } else {
        fields.set(name, port && { ...port, name, optional });
      }
    }
  };
  const visit = (currentModule: ModuleRecords, node: ts.TypeNode) => {
    if (!node) return;
    if (ts.isParenthesizedTypeNode(node)) {
      visit(currentModule, node.type);
      return;
    }
    if (ts.isIntersectionTypeNode(node)) {
      for (const part of node.types) visit(currentModule, part);
      return;
    }
    if (ts.isTypeLiteralNode(node)) {
      addProperties(currentModule, node.members);
      return;
    }
    if (!ts.isTypeReferenceNode(node) || !ts.isIdentifier(node.typeName)) return;

    const records = moduleRecords(currentModule);
    const name = node.typeName.text;
    const imported = records.imports.get(name);
    let origin: ExportResolution | undefined;
    if (imported) {
      origin = collector.resolveExportFrom(currentModule, imported.name, imported);
    } else {
      const local = records.declarations.get(name);
      if (local?.kind === "type") {
        origin = { status: "resolved", file: currentModule.file, name, kind: local.kind, declaration: local.declaration };
      }
    }
    if (!origin || origin.status !== "resolved" || !origin.declaration) return;
    const marker = `${origin.file}#${origin.name}`;
    if (seen.has(marker)) return;
    seen.add(marker);
    const originModule = collector.resolvedModule(origin.file);
    if (!originModule) return;
    if (ts.isTypeAliasDeclaration(origin.declaration)) {
      visit(originModule, origin.declaration.type);
    } else if (ts.isInterfaceDeclaration(origin.declaration)) {
      if (!origin.declaration.heritageClauses?.length) {
        addProperties(originModule, origin.declaration.members);
        return;
      }
      const sources = dependencyInterfaceSources(collector, originModule, origin.declaration);
      for (const [declaration, source] of sources ?? []) if (source) addProperties(source, declaration.members);
    }
  };
  for (const node of typeNodes) visit(module, node);
  return [...fields.values()].filter((item) => item != null);
}

export function applicationPortParameterBindings(collector: PortAdapterFactCollector, origin: Origin, owner: string): { parameters: (Slot & { index: number; name?: string })[]; unresolved: string | null } {
  if (origin.status !== "resolved") return { parameters: [], unresolved: origin.reason ?? null };
  const declaration = origin.declaration;
  let signature = ts.isFunctionLike(declaration) ? declaration : null;
  if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
    const initializer = unwrap(declaration.initializer);
    if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) signature = initializer;
  }
  const module = collector.resolvedModule(origin.file);
  if (!module) return { parameters: [], unresolved: "application-source-unavailable" };
  if (ts.isFunctionDeclaration(declaration) && module.sourceFile.statements.some((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === declaration.name?.text && !statement.body)) {
    return { parameters: [], unresolved: "overloaded-application-signature" };
  }
  if (!signature) {
    return { parameters: [], unresolved: "unsupported-application-signature" };
  }
  const docs = new Map(ts.getJSDocTags(declaration)
    .filter(ts.isJSDocParameterTag).filter((tag) => tag.typeExpression?.type)
    .map((tag) => [tag.name.getText(module.sourceFile), tag]));
  const boundParameters: (Slot & { index: number; name?: string })[] = [];
  let unresolved = null;
  const runtimeParameters = signature.parameters.filter(({ name }) => !(ts.isIdentifier(name) && name.text === "this"));
  for (const [index, parameter] of runtimeParameters.entries()) {
    const doc = docs.get(parameter.name.getText(module.sourceFile));
    if (parameter.questionToken || parameter.initializer || parameter.dotDotDotToken || doc?.isBracketed) continue;
    const types = [parameter.type, doc?.typeExpression?.type].filter((item) => item != null);
    const fields = dependencyPortFields(collector, module, types, owner);
    if (fields.length) {
      const defaults = ts.isObjectBindingPattern(parameter.name)
        ? parameter.name.elements.filter(({ initializer }) => initializer).map(({ propertyName, name }) => staticName(propertyName ?? name))
        : [];
      boundParameters.push(...fields.filter((field) => !field.optional && !defaults.includes(field.name))
        .map((field) => ({ index, ...field })));
      continue;
    }
    const port = explicitPort(collector, module, types[0], owner);
    if (port) {
      boundParameters.push({ index, ...port });
    } else {
      const observed = localPortTargets(collector, module, types, owner);
      unresolved ??= observed.targets.length ? "unsupported-application-port-slot" : observed.unresolved;
    }
  }
  return { parameters: boundParameters, unresolved };
}

export function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (current && (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current))) {
    current = current.expression;
  }
  return current;
}

export function unwrapAdapterValue(expression: ts.Expression): ts.Expression {
  let current = unwrap(expression);
  while (current && ts.isAwaitExpression(current)) current = unwrap(current.expression);
  return current;
}

export function absentValue(module: ModuleRecords, node: ts.Expression): boolean {
  return node?.kind === ts.SyntaxKind.NullKeyword || node && ts.isIdentifier(node) && node.text === "undefined" &&
    !moduleRecords(module).imports.has(node.text) && !lexicalBinding(module, node);
}

export function callablePortMember(collector: PortAdapterFactCollector, portId: string, memberName: string): boolean {
  const separator = portId.indexOf("::");
  const hash = portId.lastIndexOf("#");
  if (separator < 0 || hash <= separator + 2) return false;
  const relativeFile = portId.slice(separator + 2, hash);
  const name = portId.slice(hash + 1);
  const portModule = collector.loadFile(relativeFile);
  if (!portModule) return false;
  const origin = collector.resolveExport(portModule, name);
  if (origin.status !== "resolved") return false;
  let declaration = origin.declaration;
  if (ts.isTypeAliasDeclaration(declaration)) declaration = declaration.type;
  const members = ts.isInterfaceDeclaration(declaration) || ts.isTypeLiteralNode(declaration)
    ? declaration.members
    : [];
  return members.some((member) => {
    if (ts.isMethodSignature(member)) return staticName(member.name) === memberName;
    return ts.isPropertySignature(member) && staticName(member.name) === memberName &&
      member.type && ts.isFunctionTypeNode(member.type);
  });
}

export function objectPropertyValues(expression: ts.Expression, name: string, module: ModuleRecords, seen: Set<string> = new Set()): Value[] {
  const node = unwrap(expression);
  if (!node) return [undefined];
  if (ts.isIdentifier(node)) {
    const binding = lexicalBinding(module, node);
    const marker = binding ? `${module.file}:${binding.pos}` : "";
    const initializer = !seen.has(marker) && immutableInitializer(binding, node, module.sourceFile);
    const scope = enclosingFunction(node) ?? module.sourceFile;
    if (initializer && !assignmentNames(scope).has(node.text)) {
      return objectPropertyValues(initializer, name, module, new Set(seen).add(marker));
    }
  }
  if (ts.isConditionalExpression(node)) {
    if (node.condition.kind === ts.SyntaxKind.TrueKeyword) return objectPropertyValues(node.whenTrue, name, module, seen);
    if (node.condition.kind === ts.SyntaxKind.FalseKeyword) return objectPropertyValues(node.whenFalse, name, module, seen);
    return [...objectPropertyValues(node.whenTrue, name, module, seen), ...objectPropertyValues(node.whenFalse, name, module, seen)];
  }
  if (!ts.isObjectLiteralExpression(node)) return [undefined];
  let values: Value[] = [null];
  for (const property of node.properties) {
    if (ts.isSpreadAssignment(property)) {
      const spreadValues = objectPropertyValues(property.expression, name, module, seen);
      values = [...new Set(spreadValues.flatMap((value) => value === null ? values : [value]))];
      continue;
    }
    const propertyName = staticName(property.name);
    if (propertyName === null || propertyName === "__proto__" && ts.isPropertyAssignment(property)) {
      values = [undefined];
    }
    if (propertyName !== name) continue;
    values = [ts.isPropertyAssignment(property) ? property.initializer
      : ts.isShorthandPropertyAssignment(property) ? property.name : undefined];
  }
  return values;
}

function shadowedTypeReference(module: ModuleRecords, type: ts.TypeReferenceNode) {
  const name = ts.isIdentifier(type.typeName) ? type.typeName : type.typeName.left;
  if (!ts.isIdentifier(name)) return true;
  const binding = lexicalBinding(module, name);
  if (binding && binding !== moduleRecords(module).declarations.get(name.text)?.declaration) return true;
  for (let scope = type.parent; scope; scope = scope.parent) {
    if ((ts.isFunctionLike(scope) || ts.isClassLike(scope) || ts.isTypeAliasDeclaration(scope) || ts.isInterfaceDeclaration(scope)) &&
        scope.typeParameters?.some(parameter => parameter.name.text === name.text)) return true;
  }
  return false;
}

export function hasShadowedTypeReference(module: ModuleRecords, node: ts.Node): boolean {
  if (ts.isTypeReferenceNode(node) && shadowedTypeReference(module, node)) return true;
  return ts.forEachChild(node, child => hasShadowedTypeReference(module, child) || undefined) ?? false;
}

function contextualSignature(collector: PortAdapterFactCollector, module: ModuleRecords, type: ts.TypeNode, member?: string,
  seen = new Set<ts.Node>()): { module: ModuleRecords; signature: ts.SignatureDeclaration } | null {
  if (ts.isParenthesizedTypeNode(type)) return contextualSignature(collector, module, type.type, member, seen);
  if (member === undefined && ts.isFunctionTypeNode(type)) return { module, signature: type };
  let members: readonly ts.TypeElement[];
  if (ts.isTypeLiteralNode(type)) {
    members = type.members;
  } else {
    if (!ts.isTypeReferenceNode(type) || shadowedTypeReference(module, type)) return null;
    const origin = collector.resolveTypeOrigin(module, type);
    if (origin.status !== "resolved" || seen.has(origin.declaration)) return null;
    const declaration = origin.declaration;
    seen = new Set(seen).add(declaration);
    module = collector.resolvedModule(origin.file);
    if (ts.isTypeAliasDeclaration(declaration) && !declaration.typeParameters?.length) {
      return contextualSignature(collector, module, declaration.type, member, seen);
    }
    if (!ts.isInterfaceDeclaration(declaration) || declaration.heritageClauses?.length ||
        declaration.typeParameters?.length || module.sourceFile.statements.some(statement =>
          statement !== declaration && ts.isInterfaceDeclaration(statement) && statement.name.text === declaration.name.text)) return null;
    members = declaration.members;
  }
  const matches = members.filter(element => member === undefined ? ts.isCallSignatureDeclaration(element)
    : element.name && staticName(element.name) === member);
  if (matches.length !== 1) return null;
  const [signature] = matches;
  if (ts.isCallSignatureDeclaration(signature) || ts.isMethodSignature(signature)) return { module, signature };
  if (ts.isPropertySignature(signature) && signature.type) {
    return contextualSignature(collector, module, signature.type, undefined, seen);
  }
  return null;
}

function contextualAliasOrigin(collector: PortAdapterFactCollector, module: ModuleRecords, type: ts.TypeReferenceNode): ExportResolution {
  const origin = collector.resolveTypeOrigin(module, type, { allowTypeArguments: true });
  if (origin.status !== "unknown" || origin.reason !== "external-module" || !ts.isIdentifier(type.typeName)) return origin;
  const imported = moduleRecords(module).imports.get(type.typeName.text);
  if (!imported) return origin;
  const resolution = ts.resolveModuleName(imported.from, module.file, {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
  }, ts.sys).resolvedModule;
  if (!resolution || !/[\\/]node_modules[\\/]/.test(resolution.resolvedFileName) ||
      !/\.d\.[cm]?ts$/i.test(resolution.resolvedFileName)) return origin;
  return collector.resolveExport(collector.loader.load(resolution.resolvedFileName), imported.name);
}

function genericAliasParameter(collector: PortAdapterFactCollector, module: ModuleRecords, type: ts.TypeNode, index: number) {
  if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName) || !type.typeArguments?.length) return null;
  const origin = contextualAliasOrigin(collector, module, type);
  if (origin.status !== "resolved" || !ts.isTypeAliasDeclaration(origin.declaration) || !origin.declaration.typeParameters?.length) return null;
  const aliasModule = collector.resolvedModule(origin.file);
  const contextual = aliasModule && contextualSignature(collector, aliasModule, origin.declaration.type);
  const parameterType = contextual?.signature.parameters[index]?.type;
  if (!contextual || !parameterType) return null;
  if (ts.isTypeReferenceNode(parameterType)) {
    const typeName = parameterType.typeName;
    if (!ts.isIdentifier(typeName)) return { module: contextual.module, type: parameterType };
    const typeParameterIndex = origin.declaration.typeParameters.findIndex(({ name }) =>
      ts.isIdentifier(name) && name.text === typeName.text);
    const argument = type.typeArguments[typeParameterIndex];
    if (typeParameterIndex >= 0 && argument) return { module, type: argument, directTypeArgument: true };
  }
  return { module: contextual.module, type: parameterType };
}

function contextualParameter(collector: PortAdapterFactCollector, module: ModuleRecords, parameter: ts.ParameterDeclaration,
  containing: ts.SignatureDeclaration) {
  if (containing.typeParameters?.length) return null;
  let expression: ts.Node = containing;
  let member: string | undefined;
  while (ts.isParenthesizedExpression(expression.parent)) expression = expression.parent;
  const property = ts.isMethodDeclaration(expression) ? expression :
    ts.isPropertyAssignment(expression.parent) && expression.parent.initializer === expression ? expression.parent : null;
  if (property && ts.isObjectLiteralExpression(property.parent)) {
    const name = staticName(property.name);
    if (name === null) return null;
    member = name;
    expression = property.parent;
  } else if (!ts.isArrowFunction(containing) && !ts.isFunctionExpression(containing)) {
    return null;
  }
  while (ts.isParenthesizedExpression(expression.parent)) expression = expression.parent;
  const variable = expression.parent;
  if (!ts.isVariableDeclaration(variable) || variable.initializer !== expression || !variable.type) return null;
  const resolved = contextualSignature(collector, module, variable.type, member);
  const runtimeParameters = (signature: ts.SignatureDeclaration) => signature.parameters.filter(({ name }) =>
    !(ts.isIdentifier(name) && name.text === "this"));
  const index = runtimeParameters(containing).indexOf(parameter);
  const parameters = resolved && !resolved.signature.typeParameters?.length ? runtimeParameters(resolved.signature) : [];
  if (parameters.slice(0, index + 1).some(item => item.dotDotDotToken)) return null;
  const source = parameters[index];
  const sourceType = source?.type && resolved ? { module: resolved.module, type: source.type } :
    genericAliasParameter(collector, module, variable.type, index);
  if (!sourceType || !("directTypeArgument" in sourceType && sourceType.directTypeArgument) &&
      hasShadowedTypeReference(sourceType.module, sourceType.type)) return null;
  return { module: sourceType.module, type: sourceType.type, ...(source ? { initializer: source.initializer, optional: source.questionToken } : {}) };
}

export function forwardedPort(collector: PortAdapterFactCollector, module: ModuleRecords, node: ts.Expression, owner: string, includeOptional: boolean | undefined, expected: Slot): Slot | null {
  const reference = ts.isPropertyAccessExpression(node) && !node.questionDotToken ? node.expression : node;
  if (!ts.isIdentifier(reference)) return null;
  const parameter = lexicalBinding(module, reference);
  if (!parameter || !ts.isParameter(parameter) || !ts.isIdentifier(parameter.name) || parameter.dotDotDotToken ||
      parameter.initializer || parameter.questionToken && !includeOptional) return null;
  const containing = enclosingFunction(parameter);
  if (!containing || assignmentNames(containing).has(reference.text) ||
      !parameter.type && bindingWritten(module, containing, parameter, reference.text)) return null;
  const source = parameter.type ? { module, type: parameter.type, initializer: parameter.initializer, optional: parameter.questionToken }
    : contextualParameter(collector, module, parameter, containing);
  if (!source?.type || source.initializer || source.optional && !includeOptional) return null;
  if (node === reference) return explicitPort(collector, source.module, source.type, owner, { expected });
  if (!ts.isPropertyAccessExpression(node)) return null;
  return dependencyPortFields(collector, source.module, [source.type], owner, { expected })
    .find((field) => field.name === node.name.text && (includeOptional || !field.optional)) ?? null;
}

export function callableDeclaration(declaration: ts.Node): ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | null {
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  const raw = ts.isVariableDeclaration(declaration) && declaration.initializer && unwrap(declaration.initializer);
  return raw && (ts.isArrowFunction(raw) || ts.isFunctionExpression(raw)) ? raw : null;
}

export function localPortTargets(collector: PortAdapterFactCollector, module: ModuleRecords, typeNodes: ts.TypeNode[], owner: string): { targets: (TypeTarget & { symbol: CollectedSymbol })[]; unresolved: string | null } {
  const resolved = collector.collectTypeTargets(module, typeNodes, owner);
  const directional = collector.hasDirectionalPorts(owner);
  return {
    ...resolved,
    targets: resolved.targets.filter((target): target is typeof target & { symbol: NonNullable<typeof target.symbol> } => Boolean( target.isPort && target.sameOwner && target.symbol &&
      (target.direction === "out" || !directional && target.direction === null))),
  };
}
