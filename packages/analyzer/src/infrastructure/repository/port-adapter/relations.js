import ts from "typescript";

import { bindingNames, staticName } from "#src/infrastructure/repository/port-adapter/ast.js";
import { moduleRecords } from "#src/infrastructure/repository/port-adapter/modules.js";

const PORT_NODE = "feature.ports-dir";
const ADAPTER_NODE = "feature.adapters-dir";
const INFRASTRUCTURE_NODE = "feature.infrastructure";
const APP_NODE = "feature.application";
const COMPOSITION_NODE = "feature.composition";

function functionLabel(node, sourceFile) {
  let current = node;
  while (current && !ts.isSourceFile(current)) {
    if ((ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) && current.name) {
      return current.name.getText(sourceFile);
    }
    if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current)) && ts.isVariableDeclaration(current.parent) && ts.isIdentifier(current.parent.name)) {
      return current.parent.name.text;
    }
    current = current.parent;
  }
  return null;
}

function enclosingFunction(node) {
  let current = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isFunctionLike(current)) return current;
    current = current.parent;
  }
  return null;
}

function declaredNames(statement) {
  if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.flatMap((declaration) => bindingNames(declaration.name));
  if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) && statement.name) {
    return [statement.name.text];
  }
  return [];
}

function isShadowed(module, localName, referenceNode) {
  let scope = referenceNode.parent;
  while (scope && !ts.isSourceFile(scope)) {
    if (ts.isFunctionLike(scope)) {
      // Method names are not lexical bindings. A method called `sleep` still
      // resolves an imported `sleep` from its body; named functions and
      // function expressions do bind their own names.
      if ((ts.isFunctionDeclaration(scope) || ts.isFunctionExpression(scope)) &&
        scope.name && ts.isIdentifier(scope.name) && scope.name.text === localName) return true;
      if (scope.parameters.some((parameter) => bindingNames(parameter.name).includes(localName))) return true;
    }
    if (ts.isBlock(scope)) {
      for (const statement of scope.statements) {
        if (declaredNames(statement).includes(localName)) return true;
      }
    }
    if (ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) {
      const initializer = scope.initializer;
      if (ts.isVariableDeclarationList(initializer) &&
        initializer.declarations.some((declaration) => bindingNames(declaration.name).includes(localName))) return true;
    }
    if (ts.isCatchClause(scope) && scope.variableDeclaration &&
      bindingNames(scope.variableDeclaration.name).includes(localName)) return true;
    scope = scope.parent;
  }
  return false;
}

function importOrigin(collector, module, localName, referenceNode) {
  const imported = moduleRecords(module).imports.get(localName);
  if (referenceNode && isShadowed(module, localName, referenceNode)) return { status: "shadowed", imported };
  if (!imported) return { status: "missing" };
  if (imported.typeOnly) return { status: "type-only", imported };
  const target = collector.resolveSpecifier(module.file, imported.from);
  if (!target.file) return { status: "unknown", reason: target.reason, imported };
  const origin = collector.resolveExport(collector.loadFile(target.file), imported.name);
  return { ...origin, imported, targetFile: target.file };
}

function targetFunction(collector, origin, nodeId) {
  if (origin.status !== "resolved" || !origin.declaration) return null;
  const boundary = collector.boundary(origin.file, nodeId);
  if (!boundary) return null;
  return { boundary, origin };
}

function sourceSymbol(collector, file, node, responsibility, fallback) {
  const module = collector.loadFile(file);
  const name = functionLabel(node, module.sourceFile) ?? fallback;
  return collector.addSymbol(collector.nodeForFile(file)?.owner ?? "repository", file, name, responsibility, node);
}

function localPortTargets(collector, module, typeNodes, owner) {
  const resolved = collector.collectTypeTargets(module, typeNodes, owner);
  return {
    ...resolved,
    targets: resolved.targets.filter((target) => target.isPort && target.sameOwner && target.symbol &&
      (target.direction === null || target.direction === "out")),
  };
}

export function collectApplicationUses(collector) {
  for (const file of collector.files) {
    const boundary = collector.boundary(file, APP_NODE);
    if (!boundary || collector.boundary(file, PORT_NODE)) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const visit = (node) => {
      if (ts.isFunctionLike(node)) {
        const label = functionLabel(node, module.sourceFile);
        if (label) {
          const symbol = collector.addSymbol(boundary.owner, file, label, "application-entry", node);
          const docs = new Map(ts.getJSDocTags(node)
            .filter((tag) => tag.kind === ts.SyntaxKind.JSDocParameterTag && tag.name && tag.typeExpression?.type)
            .map((tag) => [tag.name.getText(module.sourceFile), tag.typeExpression.type]));
          for (const [index, parameter] of node.parameters.entries()) {
            const types = [parameter.type, docs.get(parameter.name.getText(module.sourceFile))].filter(Boolean);
            const resolved = localPortTargets(collector, module, types, boundary.owner);
            for (const target of resolved.targets) {
              collector.addRelation("use", symbol.id, target.symbol.id, collector.locationForDeclaration(file, parameter), "typed-application-parameter");
            }
            if (resolved.unresolved && resolved.targets.length === 0) {
              collector.addUnknown(file, parameter, "unresolved-application-port-use", { owner: boundary.owner, parameter: index, reasonDetail: resolved.unresolved });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(module.sourceFile);
  }
}

export function collectUiBindings(collector) {
  for (const file of collector.files) {
    const node = collector.nodeForFile(file);
    if (!node || node.role !== "ui") continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const visit = (current) => {
      if (ts.isCallExpression(current) && ts.isIdentifier(current.expression)) {
        const origin = importOrigin(collector, module, current.expression.text, current.expression);
        const resolved = targetFunction(collector, origin, APP_NODE);
        if (resolved && !collector.boundary(resolved.origin.file, PORT_NODE)) {
          const app = collector.addSymbol(resolved.boundary.owner, resolved.origin.file, resolved.origin.name, "application-entry", resolved.origin.declaration);
          const containing = enclosingFunction(current) ?? module.sourceFile;
          const source = sourceSymbol(collector, file, containing, "inbound-adapter", `<binding@${collector.location(file, current).line}>`);
          collector.addRelation("binding", source.id, app.id, collector.location(file, current), "direct-ui-application-call");
        } else if (origin.status === "unknown" && origin.imported && isLocalSpecifier(collector, module, origin.imported.from)) {
          collector.addUnknown(file, current, "unresolved-ui-application-binding", { reasonDetail: origin.reason });
        }
      }
      ts.forEachChild(current, visit);
    };
    visit(module.sourceFile);
  }
}

function isLocalSpecifier(collector, module, specifier) {
  if (typeof specifier !== "string") return false;
  if (specifier.startsWith(".") || specifier.startsWith("#")) return true;
  return collector.resolveSpecifier(module.file, specifier).reason !== "external-module";
}

function adapterPointForOrigin(collector, origin, points) {
  if (origin.status !== "resolved") return null;
  const adapterBoundary = collector.boundary(origin.file, ADAPTER_NODE);
  const boundary = adapterBoundary ?? collector.boundary(origin.file, INFRASTRUCTURE_NODE);
  if (!boundary) return null;
  const id = collector.symbolId(boundary.owner, origin.file, origin.name);
  const point = points.get(id);
  if (!point) return null;
  if (adapterBoundary) return id;
  return point.provenance === "explicit-infrastructure-port-type" ? id : null;
}

function applicationEntryForOrigin(collector, origin) {
  const resolved = targetFunction(collector, origin, APP_NODE);
  if (!resolved || collector.boundary(origin.file, PORT_NODE)) return null;
  return collector.addSymbol(resolved.boundary.owner, origin.file, origin.name, "application-entry", origin.declaration).id;
}

function hasActiveQueryIntegration(collector, boundary) {
  const references = Array.isArray(collector.references) ? collector.references : [collector.references];
  return references.some((reference) => {
    const ownsComposition = reference?.nodes?.some((node) => node.owner === boundary.owner && node.nodeId === COMPOSITION_NODE);
    const query = reference?.decisionRecord?.some((record) => record.id === "server-cache-library" &&
      record.value === "tanstack-query" && record.active === true);
    const cacheEnabled = reference?.extensionRecord?.some((record) => record.id === "server-cache" && record.enabled === true);
    return ownsComposition && query && cacheEnabled;
  });
}

function directMutationCallbackCall(call) {
  const options = unwrap(call.arguments[0]);
  if (!options || !ts.isObjectLiteralExpression(options)) return null;
  const mutationFn = options.properties.find((property) =>
    ts.isPropertyAssignment(property) && staticName(property.name) === "mutationFn");
  if (!mutationFn) return null;
  const callback = unwrap(mutationFn.initializer);
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return null;
  if (!ts.isBlock(callback.body)) {
    const expression = unwrap(callback.body);
    return expression && ts.isCallExpression(expression) ? expression : null;
  }
  if (callback.body.statements.length !== 1) return null;
  const [statement] = callback.body.statements;
  const expression = ts.isReturnStatement(statement) ? statement.expression
    : ts.isExpressionStatement(statement) ? statement.expression : null;
  const direct = expression && unwrap(expression);
  return direct && ts.isCallExpression(direct) ? direct : null;
}

function queryMutationApplication(collector, module, call, owner) {
  const hook = importOrigin(collector, module, call.expression.text, call.expression);
  if (hook.status === "shadowed" || hook.imported?.typeOnly || hook.imported?.from !== "@tanstack/react-query" ||
    hook.imported.name !== "useMutation") return null;
  const applicationCall = directMutationCallbackCall(call);
  if (!applicationCall || !ts.isIdentifier(applicationCall.expression)) return null;
  const origin = importOrigin(collector, module, applicationCall.expression.text, applicationCall.expression);
  const entryId = applicationEntryForOrigin(collector, origin);
  return entryId?.startsWith(`${owner}::`) ? { applicationCall, entryId } : null;
}

function dependencyPortFields(collector, module, typeNodes, owner, { includeOptional = false } = {}) {
  const fields = new Map();
  const seen = new Set();
  const addProperties = (currentModule, members) => {
    for (const member of members) {
      if (!ts.isPropertySignature(member) || member.questionToken && !includeOptional || !member.type) continue;
      const name = staticName(member.name);
      if (!name) continue;
      const resolved = collector.collectTypeTargets(currentModule, [member.type], owner);
      const portIds = [...new Set(resolved.targets
        .filter((target) => target.isPort && target.sameOwner && target.symbol &&
          (target.direction === null || target.direction === "out"))
        .map((target) => target.symbol.id))];
      if (resolved.unresolved || portIds.length !== 1) continue;
      const existing = fields.get(name) ?? [];
      fields.set(name, [...new Set([...existing, ...portIds])]);
    }
  };
  const visit = (currentModule, node) => {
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
    let origin;
    if (imported) {
      origin = collector.resolveExportFrom(currentModule, imported.name, imported);
    } else {
      const local = records.declarations.get(name);
      if (local?.kind === "type") {
        origin = { status: "resolved", file: currentModule.file, name, declaration: local.declaration };
      }
    }
    if (!origin || origin.status !== "resolved" || !origin.declaration) return;
    const marker = `${origin.file}#${origin.name}`;
    if (seen.has(marker)) return;
    seen.add(marker);
    const originModule = collector.loadFile(origin.file);
    if (!originModule) return;
    if (ts.isTypeAliasDeclaration(origin.declaration)) {
      visit(originModule, origin.declaration.type);
    } else if (ts.isInterfaceDeclaration(origin.declaration)) {
      addProperties(originModule, origin.declaration.members);
      for (const heritage of origin.declaration.heritageClauses ?? []) {
        for (const type of heritage.types) visit(originModule, type);
      }
    }
  };
  for (const node of typeNodes) visit(module, node);
  return [...fields].map(([name, portIds]) => ({ name, portIds }));
}

function applicationPortParameterBindings(collector, origin, owner) {
  if (origin.status !== "resolved") return { parameters: [], unresolved: origin.reason ?? null };
  let declaration = origin.declaration;
  let parameters = ts.isFunctionLike(declaration) ? declaration.parameters : [];
  if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
    const initializer = unwrap(declaration.initializer);
    if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) parameters = initializer.parameters;
  }
  const module = collector.loadFile(origin.file);
  if (!module) return { parameters: [], unresolved: "application-source-unavailable" };
  const docs = new Map(ts.getJSDocTags(declaration)
    .filter((tag) => tag.kind === ts.SyntaxKind.JSDocParameterTag && tag.name && tag.typeExpression?.type)
    .map((tag) => [tag.name.getText(module.sourceFile), tag.typeExpression.type]));
  const boundParameters = [];
  let unresolved = null;
  for (const [index, parameter] of parameters.entries()) {
    const types = [parameter.type, docs.get(parameter.name.getText(module.sourceFile))].filter(Boolean);
    const resolved = collector.collectTypeTargets(module, types, owner);
    const portIds = [...new Set(resolved.targets
      .filter((target) => target.isPort && target.sameOwner && target.symbol &&
        (target.direction === null || target.direction === "out"))
      .map((target) => target.symbol.id))];
    if (portIds.length > 0) {
      boundParameters.push({
        index,
        portIds,
        fields: dependencyPortFields(collector, module, types, owner),
      });
    } else if (resolved.unresolved) unresolved ??= resolved.unresolved;
  }
  return { parameters: boundParameters, unresolved };
}

function unwrap(expression) {
  let current = expression;
  while (current && (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current))) {
    current = current.expression;
  }
  return current;
}

function unwrapAdapterValue(expression) {
  let current = unwrap(expression);
  while (current && ts.isAwaitExpression(current)) current = unwrap(current.expression);
  return current;
}

function assignmentNames(scope) {
  const names = new Set();
  const collectTargetNames = (node) => {
    if (ts.isIdentifier(node)) {
      names.add(node.text);
    } else if (ts.isParenthesizedExpression(node)) {
      collectTargetNames(node.expression);
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isShorthandPropertyAssignment(property)) names.add(property.name.text);
        else if (ts.isPropertyAssignment(property)) collectTargetNames(property.initializer);
        else if (ts.isSpreadAssignment(property)) collectTargetNames(property.expression);
      }
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) {
        if (!ts.isOmittedExpression(element)) collectTargetNames(element);
      }
    } else if (ts.isSpreadElement(node)) {
      collectTargetNames(node.expression);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      collectTargetNames(node.left);
    }
  };
  const visit = (node) => {
    if (node !== scope && ts.isFunctionLike(node)) return;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      collectTargetNames(node.left);
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) {
      collectTargetNames(node.operand);
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return names;
}

function adapterVariablesAt(collector, module, referenceNode, points, owner) {
  const scopes = [];
  let current = referenceNode.parent;
  while (current) {
    if (ts.isBlock(current) || ts.isSourceFile(current) || ts.isFunctionLike(current) ||
      ts.isForStatement(current) || ts.isForInStatement(current) || ts.isForOfStatement(current) || ts.isCatchClause(current)) {
      scopes.push(current);
    }
    current = current.parent;
  }
  const values = new Map();
  const forwarded = new Map();
  const unsafe = new Set();
  for (const scope of scopes.reverse()) {
    if (ts.isFunctionLike(scope)) {
      for (const parameter of scope.parameters) {
        for (const name of bindingNames(parameter.name)) {
          values.delete(name);
          forwarded.delete(name);
          unsafe.delete(name);
        }
      }
    } else if (ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) {
      if (ts.isVariableDeclarationList(scope.initializer)) {
        for (const declaration of scope.initializer.declarations) {
          for (const name of bindingNames(declaration.name)) {
            values.delete(name);
            forwarded.delete(name);
            unsafe.add(name);
          }
        }
      }
    } else if (ts.isCatchClause(scope)) {
      for (const name of bindingNames(scope.variableDeclaration.name)) {
        values.delete(name);
        forwarded.delete(name);
        unsafe.add(name);
      }
    }
    for (const statement of scope.statements ?? []) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const name = declaration.name.text;
        const initializer = declaration.initializer && unwrapAdapterValue(declaration.initializer);
        const pointIds = adapterPointIdsInExpression(collector, module, initializer, points);
        const forwardedIds = forwardedPortInputsInExpression(collector, module, initializer, null, owner, points);
        if (pointIds.length > 0) {
          values.set(name, pointIds);
          if (forwardedIds.length > 0) forwarded.set(name, forwardedIds);
          unsafe.delete(name);
        } else {
          values.delete(name);
          if (forwardedIds.length > 0) {
            forwarded.set(name, forwardedIds);
            unsafe.delete(name);
          } else {
            forwarded.delete(name);
            unsafe.delete(name);
          }
        }
      }
    }
    for (const name of assignmentNames(scope)) {
      if (values.has(name) || forwarded.has(name)) {
        values.delete(name);
        forwarded.delete(name);
        unsafe.add(name);
      }
    }
  }
  return { values, forwarded, unsafe };
}

function adapterPointIdsInExpression(collector, module, expression, points) {
  if (!expression) return [];
  if (ts.isAwaitExpression(expression)) return adapterPointIdsInExpression(collector, module, expression.expression, points);
  if (ts.isConditionalExpression(expression)) {
    return [...new Set([...adapterPointIdsInExpression(collector, module, expression.whenTrue, points),
      ...adapterPointIdsInExpression(collector, module, expression.whenFalse, points)])];
  }
  if (ts.isBinaryExpression(expression) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(expression.operatorToken.kind)) {
    return [...new Set([...adapterPointIdsInExpression(collector, module, expression.left, points),
      ...adapterPointIdsInExpression(collector, module, expression.right, points)])];
  }
  const reference = ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) ? expression.expression
    : ts.isIdentifier(expression) ? expression : null;
  if (!reference) return [];
  const origin = importOrigin(collector, module, reference.text, reference);
  const pointId = adapterPointForOrigin(collector, origin, points);
  return pointId ? [pointId] : [];
}

function forwardedPortInputsInExpression(collector, module, expression, expectedPortIds, owner, points) {
  if (!expression) return [];
  if (ts.isAwaitExpression(expression)) return forwardedPortInputsInExpression(collector, module, expression.expression, expectedPortIds, owner, points);
  if (ts.isConditionalExpression(expression)) {
    return [...new Set([...forwardedPortInputsInExpression(collector, module, expression.whenTrue, expectedPortIds, owner, points),
      ...forwardedPortInputsInExpression(collector, module, expression.whenFalse, expectedPortIds, owner, points)])];
  }
  if (ts.isBinaryExpression(expression) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(expression.operatorToken.kind)) {
    const property = unwrapAdapterValue(expression.left);
    const includeOptional = Boolean(property && ts.isPropertyAccessExpression(property));
    return [...new Set([
      ...forwardedPortInputs(collector, module, expression.left, expectedPortIds, owner, { includeOptional }),
      ...forwardedPortInputsInExpression(collector, module, expression.left, expectedPortIds, owner, points),
      ...forwardedPortInputsInExpression(collector, module, expression.right, expectedPortIds, owner, points),
    ])];
  }
  return forwardedPortInputs(collector, module, expression, expectedPortIds, owner);
}

function containsAdapterValue(collector, module, expression, points, variables) {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (ts.isIdentifier(node) && (variables.values.has(node.text) || variables.unsafe.has(node.text))) {
      found = true;
      return;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const origin = importOrigin(collector, module, node.expression.text, node.expression);
      if (adapterPointForOrigin(collector, origin, points)) {
        found = true;
        return;
      }
    }
    if (ts.isIdentifier(node)) {
      const origin = importOrigin(collector, module, node.text, node);
      if (adapterPointForOrigin(collector, origin, points)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(expression);
  return found;
}

function callablePortMember(collector, portId, memberName) {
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

function adapterOperationIds(collector, adapterIds, memberName, points) {
  return adapterIds.filter((adapterId) => {
    const point = points.get(adapterId);
    if (!point || point.status !== "declared") return false;
    const separator = adapterId.indexOf("::");
    if (separator < 0) return false;
    const owner = adapterId.slice(0, separator);
    return point.ports.some((portId) => portId.startsWith(`${owner}::`) &&
      callablePortMember(collector, portId, memberName));
  });
}

function adapterValue(collector, module, expression, points, variables) {
  const node = unwrapAdapterValue(expression);
  if (!node) return { ids: [], unknown: false };
  if (ts.isIdentifier(node)) {
    if (variables.values.has(node.text)) return { ids: variables.values.get(node.text), unknown: false };
    const origin = importOrigin(collector, module, node.text, node);
    const pointId = adapterPointForOrigin(collector, origin, points);
    if (pointId) return { ids: [pointId], unknown: false };
    return { ids: [], unknown: variables.unsafe.has(node.text) };
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const origin = importOrigin(collector, module, node.expression.text, node.expression);
    const pointId = adapterPointForOrigin(collector, origin, points);
    if (pointId) return { ids: [pointId], unknown: false };
    return { ids: [], unknown: (origin.status === "unknown" || origin.status === "shadowed") &&
      origin.imported && isLocalSpecifier(collector, module, origin.imported.from) };
  }
  if (ts.isPropertyAccessExpression(node)) {
    const base = adapterValue(collector, module, node.expression, points, variables);
    const memberName = staticName(node.name);
    const ids = memberName ? adapterOperationIds(collector, base.ids, memberName, points) : [];
    if (ids.length > 0) return { ids, unknown: false };
    return {
      ids: [],
      unknown: base.unknown || base.ids.length > 0 || containsAdapterValue(collector, module, node, points, variables),
    };
  }
  if (ts.isElementAccessExpression(node)) {
    const base = adapterValue(collector, module, node.expression, points, variables);
    return { ids: [], unknown: base.ids.length > 0 || base.unknown || containsAdapterValue(collector, module, node, points, variables) };
  }
  if (ts.isObjectLiteralExpression(node)) {
    const ids = new Set();
    let unknown = false;
    for (const property of node.properties) {
      if (ts.isPropertyAssignment(property)) {
        const value = adapterValue(collector, module, property.initializer, points, variables);
        value.ids.forEach((id) => ids.add(id));
        unknown ||= value.unknown;
      } else if (ts.isShorthandPropertyAssignment(property)) {
        const value = adapterValue(collector, module, property.name, points, variables);
        value.ids.forEach((id) => ids.add(id));
        unknown ||= value.unknown;
      } else if (ts.isSpreadAssignment(property)) {
        unknown ||= containsAdapterValue(collector, module, property.expression, points, variables);
      }
    }
    return { ids: [...ids], unknown };
  }
  if (ts.isCallExpression(node) || ts.isConditionalExpression(node) || ts.isAwaitExpression(node)) {
    return { ids: [], unknown: containsAdapterValue(collector, module, node, points, variables) };
  }
  return { ids: [], unknown: false };
}

function objectPropertyValue(expression, name) {
  const node = unwrap(expression);
  if (!node) return undefined;
  if (ts.isConditionalExpression(node)) {
    const trueValue = objectPropertyValue(node.whenTrue, name);
    const falseValue = objectPropertyValue(node.whenFalse, name);
    return trueValue === null && falseValue === null ? null : undefined;
  }
  if (!ts.isObjectLiteralExpression(node)) return undefined;
  for (let index = node.properties.length - 1; index >= 0; index -= 1) {
    const property = node.properties[index];
    if (ts.isSpreadAssignment(property)) {
      const spreadValue = objectPropertyValue(property.expression, name);
      if (spreadValue !== null) return spreadValue;
      continue;
    }
    const propertyName = staticName(property.name);
    if (propertyName === null) return undefined;
    if (propertyName !== name) continue;
    if (ts.isPropertyAssignment(property)) return property.initializer;
    if (ts.isShorthandPropertyAssignment(property)) return property.name;
    return undefined;
  }
  return null;
}

function adaptersForPorts(adapterIds, portIds, points) {
  if (!portIds.length) return [];
  return adapterIds.filter((adapterId) => {
    const point = points.get(adapterId);
    return point?.status === "declared" && portIds.every((portId) => point.ports.includes(portId));
  });
}

function forwardedPortInputs(collector, module, expression, expectedPortIds, owner, { includeOptional = false } = {}) {
  const node = unwrapAdapterValue(expression);
  if (!node || !ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression)) return [];
  const containing = enclosingFunction(node);
  const parameter = containing?.parameters.find((candidate) =>
    ts.isIdentifier(candidate.name) && candidate.name.text === node.expression.text);
  if (!parameter?.type) return [];
  const field = dependencyPortFields(collector, module, [parameter.type], owner, { includeOptional })
    .find((candidate) => candidate.name === staticName(node.name));
  return field?.portIds.filter((portId) => !expectedPortIds || expectedPortIds.includes(portId)) ?? [];
}

function compositionValueEvidence(collector, module, expression, points, variables, portIds, owner, options = {}) {
  const node = unwrapAdapterValue(expression);
  if (node && (ts.isConditionalExpression(node) || ts.isBinaryExpression(node) &&
      [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind))) {
    const branches = ts.isConditionalExpression(node)
      ? [node.whenTrue, node.whenFalse]
      : [node.left, node.right];
    const includeOptional = ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind);
    const outcomes = branches.map((branch, index) => compositionValueEvidence(collector, module, branch, points, variables, portIds, owner, {
      includeOptional: includeOptional && index === 0,
    }));
    return { evidence: outcomes.flatMap((outcome) => outcome.evidence), unknown: outcomes.some((outcome) => outcome.unknown) };
  }
  const value = adapterValue(collector, module, node, points, variables);
  const adapters = adaptersForPorts(value.ids, portIds, points);
  const forwarded = [...new Set([
    ...(ts.isIdentifier(node) ? (variables.forwarded.get(node.text) ?? []).filter((portId) => portIds.includes(portId)) : []),
    ...forwardedPortInputs(collector, module, node, portIds, owner, options),
  ])];
  return {
    evidence: [
      ...adapters.map((adapterId) => ({ provenance: `passes-adapter:${adapterId}` })),
      ...forwarded.map((portId) => ({ provenance: `forwards-port-input:${portId}` })),
    ],
    unknown: value.unknown || adapters.length === 0 && forwarded.length === 0,
  };
}

function compositionAdapterPoints(collector) {
  const points = new Map(collector.adapterPoints.map((point) => [point.symbolId, point]));
  const implementations = new Map();
  for (const relation of collector.relations) {
    if (relation.kind !== "implementation" || relation.provenance !== "explicit-infrastructure-port-type" ||
      relation.recognition !== "recognized") continue;
    const source = collector.symbols.get(relation.source);
    const target = collector.symbols.get(relation.target);
    if (!source?.responsibilities.includes("outbound-adapter") || !target?.responsibilities.includes("outbound-port") ||
      source.owner !== target.owner || !target.id.startsWith(`${source.owner}::`)) continue;
    const sourceFile = collector.files.find((file) => collector.symbolId(source.owner, file, source.name) === source.id);
    const boundary = sourceFile && collector.boundary(sourceFile, INFRASTRUCTURE_NODE);
    if (!boundary || boundary.owner !== source.owner || collector.boundary(sourceFile, ADAPTER_NODE)) continue;
    const ports = implementations.get(source.id) ?? new Set();
    ports.add(target.id);
    implementations.set(source.id, ports);
  }
  for (const [symbolId, ports] of implementations) {
    const symbol = collector.symbols.get(symbolId);
    points.set(symbolId, {
      symbolId,
      file: symbol.file,
      name: symbol.name,
      location: symbol.location,
      status: "declared",
      ports: [...ports],
      provenance: "explicit-infrastructure-port-type",
    });
  }
  return points;
}

export function collectCompositionRelations(collector) {
  const points = compositionAdapterPoints(collector);
  for (const file of collector.files) {
    const boundary = collector.boundary(file, COMPOSITION_NODE);
    if (!boundary) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const queryIntegrationActive = hasActiveQueryIntegration(collector, boundary);
    const composeSymbol = (node) => sourceSymbol(collector, file, node ?? module.sourceFile, "composition", "<module>");
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const origin = importOrigin(collector, module, node.expression.text, node.expression);
        if (queryIntegrationActive) {
          const queryBinding = queryMutationApplication(collector, module, node, boundary.owner);
          const containing = enclosingFunction(node);
          if (queryBinding && containing && functionLabel(containing, module.sourceFile)) {
            const binding = sourceSymbol(collector, file, containing, "composition", "<module>");
            sourceSymbol(collector, file, containing, "inbound-adapter", "<module>");
            collector.addRelation("binding", binding.id, queryBinding.entryId,
              collector.location(file, queryBinding.applicationCall), "direct-query-mutation-binding");
          }
        }
        const pointId = adapterPointForOrigin(collector, origin, points);
        const entryId = applicationEntryForOrigin(collector, origin);
        if (pointId) {
          const composition = composeSymbol(node);
          collector.addRelation("composition", composition.id, pointId, collector.location(file, node), "direct-adapter-factory-call");
        }
        if (entryId) {
          const composition = composeSymbol(node);
          collector.addRelation("composition", composition.id, entryId, collector.location(file, node), "direct-application-factory-call");
          const expected = applicationPortParameterBindings(collector, origin, boundary.owner);
          for (const parameter of expected.parameters) {
            const { index } = parameter;
            const argument = node.arguments[index];
            if (!argument) {
              collector.addUnknown(file, node, "missing-composition-port-argument", { owner: boundary.owner, targetId: entryId, parameter: index });
              continue;
            }
            const variables = adapterVariablesAt(collector, module, argument, points, boundary.owner);
            if (parameter.fields.length > 0) {
              for (const field of parameter.fields) {
                const fieldValue = objectPropertyValue(argument, field.name);
                if (!fieldValue) {
                  collector.addUnknown(file, argument, "unsupported-or-dynamic-composition-binding", {
                    owner: boundary.owner, targetId: entryId, parameter: index, dependency: field.name,
                  });
                  continue;
                }
                const value = compositionValueEvidence(collector, module, fieldValue, points, variables, field.portIds, boundary.owner);
                for (const evidence of value.evidence) {
                  collector.addRelation("composition", composition.id, entryId, collector.location(file, fieldValue), evidence.provenance);
                }
                if (value.unknown) {
                  collector.addUnknown(file, fieldValue, "unsupported-or-dynamic-composition-binding", {
                    owner: boundary.owner, targetId: entryId, parameter: index, dependency: field.name,
                  });
                }
              }
            } else if (ts.isObjectLiteralExpression(unwrap(argument))) {
              collector.addUnknown(file, argument, "unsupported-or-dynamic-composition-binding", {
                owner: boundary.owner, targetId: entryId, parameter: index,
              });
            } else {
              const value = compositionValueEvidence(collector, module, argument, points, variables, parameter.portIds, boundary.owner);
              for (const evidence of value.evidence) {
                collector.addRelation("composition", composition.id, entryId, collector.location(file, argument), evidence.provenance);
              }
              if (value.unknown) {
                collector.addUnknown(file, argument, "unsupported-or-dynamic-composition-binding", { owner: boundary.owner, targetId: entryId, parameter: index });
              }
            }
          }
          if (expected.unresolved && expected.parameters.length === 0) {
            collector.addUnknown(file, node, "unresolved-composition-target-ports", { owner: boundary.owner, targetId: entryId, reasonDetail: expected.unresolved });
          }
        } else if (origin.status === "unknown" && origin.imported && isLocalSpecifier(collector, module, origin.imported.from)) {
          collector.addUnknown(file, node, "unresolved-composition-call", { owner: boundary.owner, reasonDetail: origin.reason });
        } else if (origin.status === "shadowed" && origin.imported) {
          collector.addUnknown(file, node, "shadowed-composition-call", { owner: boundary.owner });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(module.sourceFile);
  }
}
