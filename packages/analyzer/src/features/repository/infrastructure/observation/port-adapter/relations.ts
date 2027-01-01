import ts from "typescript";

import { returnedExpressions, staticName } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";
import type { PortAdapterFactCollector } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { BoundaryNode, CollectedSymbol } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import { moduleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";
import type { ModuleRecords, ResolvedExport } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";
import {
  explicitPort, dependencyPortFields, unwrap,
  callableDeclaration, hasShadowedTypeReference, matchesPort, localPortTargets, enclosingFunction,
} from "#src/features/repository/infrastructure/observation/port-adapter/port-resolution.js";
import type { Field, Origin, Slot } from "#src/features/repository/infrastructure/observation/port-adapter/port-resolution.types.js";
import { bindingWritten, immutableInitializer, lexicalBinding } from "#src/features/repository/infrastructure/observation/port-adapter/value-bindings.js";

export const PORT_NODE = "feature.ports-dir";
export const APP_NODE = "feature.application";
export const COMPOSITION_NODE = "feature.composition";

export function functionLabel(node: ts.Node, sourceFile: ts.SourceFile): string | null {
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

export function importOrigin(collector: PortAdapterFactCollector, module: ModuleRecords, localName: string, referenceNode: ts.Identifier): Origin {
  const imported = moduleRecords(module).imports.get(localName);
  if (imported && referenceNode && lexicalBinding(module, referenceNode)) return { status: "shadowed", imported };
  if (!imported) return { status: "missing" };
  if (imported.typeOnly) return { status: "type-only", imported };
  const target = collector.resolveSpecifier(module.file, imported.from);
  if (target.file === null) return { status: "unknown", reason: target.reason, imported };
  const origin = collector.resolveExport(collector.loadFile(target.file), imported.name);
  return { ...origin, imported, targetFile: target.file };
}

export function callableOrigin(collector: PortAdapterFactCollector, module: ModuleRecords, expression: ts.Expression, seen: Set<string> = new Set()): Origin {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    const origin = importOrigin(collector, module, node.text, node);
    if (origin.status !== "missing") return origin;
    const binding = lexicalBinding(module, node);
    if (binding && bindingWritten(module, module.sourceFile, binding, node.text)) return origin;
    if (binding && collector.boundary(module.file, COMPOSITION_NODE) &&
        (ts.isFunctionDeclaration(binding) || immutableInitializer(binding, node, module.sourceFile) && callableDeclaration(binding))) {
      return { status: "resolved", file: module.file, name: node.text, declaration: binding, kind: "value" };
    }
    const marker = binding ? `${module.file}:${binding.pos}` : "";
    const initializer = !seen.has(marker) && immutableInitializer(binding, node, module.sourceFile);
    return initializer ? callableOrigin(collector, module, initializer, new Set(seen).add(marker)) : origin;
  }
  if (ts.isPropertyAccessExpression(node) && !node.questionDotToken && ts.isIdentifier(node.expression)) {
    const imported = moduleRecords(module).imports.get(node.expression.text);
    if (!imported?.namespace || imported.typeOnly || lexicalBinding(module, node.expression)) return { status: "missing" };
    const target = collector.resolveSpecifier(module.file, imported.from);
    if (target.file === null) return { status: "unknown", reason: target.reason, imported };
    return { ...collector.resolveExport(collector.loadFile(target.file), node.name.text), imported, targetFile: target.file };
  }
  return { status: "missing" };
}

export function targetFunction(collector: PortAdapterFactCollector, origin: Origin, nodeId: string): { boundary: BoundaryNode; origin: ResolvedExport } | null {
  if (origin.status !== "resolved" || !origin.declaration) return null;
  const boundary = collector.boundary(origin.file, nodeId);
  if (!boundary) return null;
  return { boundary, origin };
}

export function sourceSymbol(collector: PortAdapterFactCollector, file: string, node: ts.Node, responsibility: string, fallback: string): CollectedSymbol {
  const module = collector.loadFile(file);
  const name = functionLabel(node, module!.sourceFile) ?? fallback;
  return collector.addSymbol(collector.nodeForFile(file)?.owner ?? "repository", file, name, responsibility, node);
}

function localFieldsForParameter(parameter: ts.ParameterDeclaration, fields: Field[]): Map<string, Field> {
  const directFieldNames = new Map(fields.map((field) => [field.name, field]));
  const localFields = new Map<string, Field>();
  if (!ts.isObjectBindingPattern(parameter.name)) return localFields;
  for (const element of parameter.name.elements) {
    const fieldName = staticName(element.propertyName ?? element.name);
    const localName = staticName(element.name);
    const field = fieldName && directFieldNames.get(fieldName);
    if (field && localName) localFields.set(localName, field);
  }
  return localFields;
}

function destructuredPort(collector: PortAdapterFactCollector, module: ModuleRecords,
  declaration: ts.VariableDeclaration, reference: ts.Identifier, owner: string): Slot | null {
  if (!ts.isObjectBindingPattern(declaration.name) || !declaration.initializer ||
      !ts.isVariableDeclarationList(declaration.parent) || !(declaration.parent.flags & ts.NodeFlags.Const) ||
      declaration.end > reference.getStart(module.sourceFile)) return null;
  const element = declaration.name.elements.find(({ name }) => ts.isIdentifier(name) && name.text === reference.text);
  const key = element && !element.initializer && !element.dotDotDotToken && staticName(element.propertyName ?? element.name);
  const source = unwrap(declaration.initializer);
  if (!key || !ts.isIdentifier(source)) return null;
  const parameter = lexicalBinding(module, source);
  if (!parameter || !ts.isParameter(parameter) || !ts.isIdentifier(parameter.name) || !parameter.type ||
      parameter.questionToken || parameter.initializer || bindingWritten(module, module.sourceFile, parameter, source.text) ||
      hasShadowedTypeReference(module, parameter.type)) return null;
  return dependencyPortFields(collector, module, [parameter.type], owner)
    .find((field) => field.name === key && !field.optional) ?? null;
}

// A component may call source.clear() or source[action](). Both forms need
// the same owned port on every branch and a statically callable operation.
function collectPortMemberUses(collector: PortAdapterFactCollector, module: ModuleRecords, owner: string, ui: boolean): void {
  const contracts = new Map(collector.portContracts.filter((item) => item.owner === owner && item.status === "operational")
    .map((item) => [item.id, item]));
  if (!contracts.size) return;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && (ts.isElementAccessExpression(node.expression) ||
        ui && ts.isPropertyAccessExpression(node.expression))) {
      const access = node.expression;
      const portOf = (value: ts.Expression, seen: Set<ts.Node>): Slot | null => {
        const current = unwrap(value);
        if (ts.isConditionalExpression(current)) {
          const left = portOf(current.whenTrue, new Set(seen));
          const right = portOf(current.whenFalse, new Set(seen));
          return left && right && matchesPort(left, right) ? left : null;
        }
        if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
          const left = portOf(current.left, new Set(seen));
          const right = portOf(current.right, new Set(seen));
          return left && right && matchesPort(left, right) ? left : null;
        }
        if (ts.isCallExpression(current) && !current.questionDotToken) {
          const origin = callableOrigin(collector, module, current.expression);
          if (origin.status !== "resolved" || collector.nodeForFile(origin.file)?.owner !== owner ||
              /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(origin.file)) return null;
          const accessor = callableDeclaration(origin.declaration);
          if (!accessor?.type || !accessor.body || accessor.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword) ||
              !returnedExpressions(accessor.body).some(Boolean)) return null;
          const targetModule = collector.resolvedModule(origin.file);
          if (hasShadowedTypeReference(targetModule, accessor.type)) return null;
          return explicitPort(collector, targetModule, accessor.type, owner);
        }
        if (!ts.isIdentifier(current)) return null;
        const binding = lexicalBinding(module, current);
        if (!binding || seen.has(binding) || bindingWritten(module, module.sourceFile, binding, current.text)) return null;
        const next = new Set(seen).add(binding);
        if (ts.isVariableDeclaration(binding)) {
          const initializer = immutableInitializer(binding, current, module.sourceFile);
          return initializer ? portOf(initializer, next) : destructuredPort(collector, module, binding, current, owner);
        }
        if (!ts.isParameter(binding) || !binding.type) return null;
        if (ts.isIdentifier(binding.name)) return explicitPort(collector, module, binding.type, owner);
        if (!ts.isObjectBindingPattern(binding.name)) return null;
        const element = binding.name.elements.find((entry) => ts.isIdentifier(entry.name) && entry.name.text === current.text);
        const name = element && staticName(element.propertyName ?? element.name);
        return name ? dependencyPortFields(collector, module, [binding.type], owner).find((field) => field.name === name) ?? null : null;
      };
      const keys = (value: ts.Expression): string[] | null => {
        if (ts.isStringLiteral(value)) return [value.text];
        if (!ts.isIdentifier(value)) return null;
        const binding = lexicalBinding(module, value);
        if (!binding || !ts.isParameter(binding) || !binding.type || bindingWritten(module, module.sourceFile, binding, value.text)) return null;
        const types = ts.isUnionTypeNode(binding.type) ? binding.type.types : [binding.type];
        const names = types.map((type) => ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal) ? type.literal.text : null);
        return names.length && names.every((name): name is string => name !== null) ? names : null;
      };
      const port = portOf(access.expression, new Set());
      const names = ts.isPropertyAccessExpression(access) ? [access.name.text] : keys(access.argumentExpression);
      const contract = port && !port.member && contracts.get(port.portId);
      if (port && names && contract) {
        const statuses = names.map((name) => portMemberStatus(collector, contract, name));
        if (statuses.every((status) => status !== false)) {
          const context = /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(module.file) ? "test" as const : "production" as const;
          const source = sourceSymbol(collector, module.file, node, ui ? "inbound-adapter" : "application-entry", "<port-member-use>");
          const unresolved = statuses.some((status) => status === null);
          collector.addUse({ owner, port: port.portId, sourceSymbol: source.id, site: collector.location(module.file, node),
            kind: "invocation", context, status: unresolved ? "unknown" : "observed",
            ...(unresolved ? { reason: "The called port member could not be resolved as an operation." } : {}) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(module.sourceFile);
}

// Contract operation lists are syntactic summaries and may omit callable indexed
// members such as `preview: OtherPort["preview"]`. Resolve the selected member
// against the declaring port before treating a matching call as evidence.
function portMemberStatus(collector: PortAdapterFactCollector, contract: PortAdapterFactCollector["portContracts"][number], name: string): boolean | null {
  if (contract.operations.includes(name)) return true;
  const module = collector.loadFile(contract.file);
  const origin = collector.resolveExport(module, contract.name);
  if (origin.status !== "resolved") return null;
  return collector.portMemberStatus(origin.file, origin.declaration, name);
}

// Follow explicit JSX properties through statically resolved components. The
// originating declaration remains the evidence identity across package boundaries.
function collectJsxPortUses(collector: PortAdapterFactCollector, module: ModuleRecords, owner: string): void {
  const roots: { binding: ts.VariableDeclaration; port: Slot }[] = [];
  for (const statement of module.sourceFile.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.type) continue;
      const port = explicitPort(collector, module, declaration.type, owner);
      if (port && !port.member && !bindingWritten(module, module.sourceFile, declaration, declaration.name.text)) roots.push({ binding: declaration, port });
    }
  }
  for (const { binding, port } of roots) {
    const contract = collector.portContracts.find((item) => item.id === port.portId && item.owner === owner && item.status === "operational");
    if (!contract) continue;
    type Tracked = { binding: ts.Node; field?: string; local?: string };
    const trackedProperty = (parameter: ts.ParameterDeclaration, field: string): Tracked | undefined => {
      if (ts.isIdentifier(parameter.name)) return { binding: parameter, field };
      if (!ts.isObjectBindingPattern(parameter.name)) return undefined;
      const element = parameter.name.elements.find((entry) => staticName(entry.propertyName ?? entry.name) === field);
      return element && ts.isIdentifier(element.name) ? { binding: parameter, local: element.name.text } : undefined;
    };
    const testFile = (file: string) => /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
    const trace = (current: ModuleRecords, scope: ts.Node, tracked: Tracked, seen: Set<ts.Node>, depth: number, testContext: boolean) => {
      const context = testContext || testFile(current.file) ? "test" as const : "production" as const;
      if (depth > 8) {
        collector.addUse({ owner, port: port.portId, site: collector.location(current.file, scope), kind: "forwarding",
          context, status: "unknown", reason: "The JSX port forwarding depth limit was reached." });
        return;
      }
      const isTracked = (value: ts.Expression) => {
        const expression = unwrap(value);
        if (tracked.field) return ts.isPropertyAccessExpression(expression) && expression.name.text === tracked.field &&
          ts.isIdentifier(expression.expression) && lexicalBinding(current, expression.expression) === tracked.binding &&
          !bindingWritten(current, current.sourceFile, tracked.binding, expression.expression.text);
        return ts.isIdentifier(expression) && (!tracked.local || expression.text === tracked.local) &&
          lexicalBinding(current, expression) === tracked.binding && !bindingWritten(current, current.sourceFile, tracked.binding, expression.text);
      };
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && isTracked(node.expression.expression)) {
          const operation = portMemberStatus(collector, contract, node.expression.name.text);
          if (operation === false) { ts.forEachChild(node, visit); return; }
          const source = sourceSymbol(collector, module.file, binding, "composition", "<jsx-port-use>");
          collector.addUse({ owner, port: port.portId, sourceSymbol: source.id, site: collector.location(current.file, node),
            kind: "invocation", context, status: operation === true ? "observed" : "unknown",
            ...(operation === null ? { reason: "The called port member could not be resolved as an operation." } : {}) });
        }
        if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
          if (!ts.isIdentifier(node.tagName)) { ts.forEachChild(node, visit); return; }
          let field: string | undefined;
          for (const attribute of node.attributes.properties) {
            if (ts.isJsxAttribute(attribute) && ts.isIdentifier(attribute.name)) {
              if (attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression &&
                  isTracked(attribute.initializer.expression)) field = attribute.name.text;
              else if (attribute.name.text === field) field = undefined;
            }
            if (ts.isJsxSpreadAttribute(attribute)) {
              if (tracked.field && ts.isIdentifier(attribute.expression) && lexicalBinding(current, attribute.expression) === tracked.binding &&
                  !bindingWritten(current, current.sourceFile, tracked.binding, attribute.expression.text)) field = tracked.field;
              else field = undefined;
            }
          }
          if (field) {
            const local = lexicalBinding(current, node.tagName);
            const origin = local ? { status: "resolved" as const, file: current.file, declaration: local } : importOrigin(collector, current, node.tagName.text, node.tagName);
            if (origin.status !== "resolved" && /^[A-Z]/.test(node.tagName.text)) {
              collector.addUse({ owner, port: port.portId, site: collector.location(current.file, node), kind: "forwarding",
                context, status: "unknown", reason: "The JSX recipient of the port could not be resolved." });
            }
            if (origin.status === "resolved") {
              const target = callableDeclaration(origin.declaration);
              const targetModule = collector.loadFile(origin.file);
              const parameter = target?.parameters[0];
              if (!target?.body || !targetModule || seen.has(origin.declaration)) {
                collector.addUse({ owner, port: port.portId, site: collector.location(current.file, node), kind: "forwarding",
                  context, status: "unknown", reason: "The JSX recipient body could not be traced." });
              } else if (parameter) {
                const next = trackedProperty(parameter, field);
                if (next) trace(targetModule, target.body, next, new Set(seen).add(origin.declaration), depth + 1, context === "test");
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(scope);
    };
    trace(module, module.sourceFile, { binding }, new Set(), 0, false);
  }
}

export function collectApplicationUses(collector: PortAdapterFactCollector): void {
  for (const file of collector.files) {
    const boundary = collector.boundary(file, APP_NODE);
    const node = collector.nodeForFile(file);
    const source = collector.loadFile(file);
    if (node?.owner && source && !collector.boundary(file, PORT_NODE)) {
      collectPortMemberUses(collector, source, node.owner, node.role === "ui");
      collectJsxPortUses(collector, source, node.owner);
    }
    if (!boundary || collector.boundary(file, PORT_NODE)) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const visit = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) {
        const label = functionLabel(node, module.sourceFile);
        if (label) {
          const symbol = collector.addSymbol(boundary.owner, file, label, "application-entry", node);
          const docs = new Map(ts.getJSDocTags(node)
            .filter(ts.isJSDocParameterTag).filter((tag) => tag.typeExpression?.type)
            .map((tag) => [tag.name.getText(module.sourceFile), tag.typeExpression?.type]));
          for (const [index, parameter] of node.parameters.entries()) {
            const types = [parameter.type, docs.get(parameter.name.getText(module.sourceFile))].filter((item) => item != null);
            const resolved = localPortTargets(collector, module, types, boundary.owner);
            const fields = dependencyPortFields(collector, module, types, boundary.owner);
            for (const target of resolved.targets) {
              const context = /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)
                ? "test" as const : "production" as const;
              const sourceSymbol = symbol.id;
              const site = collector.locationForDeclaration(file, parameter);
              collector.addUse({ owner: boundary.owner, port: target.symbol.id, sourceSymbol, site,
                kind: "type", context, status: "observed" });
              collector.addRelation("use", symbol.id, target.symbol.id, collector.locationForDeclaration(file, parameter), "typed-application-parameter");
              const body = "body" in node ? node.body : undefined;
              if (!ts.isIdentifier(parameter.name) || !body) continue;
              const parameterName = parameter.name.text;
              const visitUse = (candidate: ts.Node) => {
                const isCall = ts.isCallExpression(candidate);
                const expression = isCall ? candidate.expression : undefined;
                const isMethod = expression && ts.isPropertyAccessExpression(expression) &&
                  ts.isIdentifier(expression.expression) && expression.expression.text === parameterName;
                const isCallable = expression && ts.isIdentifier(expression) && expression.text === parameterName;
                if (isMethod || isCallable) {
                  collector.addUse({ owner: boundary.owner, port: target.symbol.id, sourceSymbol,
                    site: collector.location(file, candidate), kind: "invocation", context, status: "observed" });
                }
                ts.forEachChild(candidate, visitUse);
              };
              visitUse(body);
            }
            const directFieldNames = new Map(fields.map((field) => [field.name, field]));
            const localFields = localFieldsForParameter(parameter, fields);
            const body = "body" in node ? node.body : undefined;
            if (body && (localFields.size > 0 || ts.isIdentifier(parameter.name) && directFieldNames.size > 0)) {
              const context = /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)
                ? "test" as const : "production" as const;
              const visitFieldUse = (candidate: ts.Node) => {
                if (ts.isCallExpression(candidate)) {
                  const expression = candidate.expression;
                  let field = ts.isIdentifier(expression) ? localFields.get(expression.text) : undefined;
                  if (!field && ts.isPropertyAccessExpression(expression)) {
                    const receiver = expression.expression;
                    if (ts.isIdentifier(receiver)) {
                      field = localFields.get(receiver.text) ?? (ts.isIdentifier(parameter.name) && receiver.text === parameter.name.text
                        ? directFieldNames.get(expression.name.text) : undefined);
                    } else if (ts.isPropertyAccessExpression(receiver) && ts.isIdentifier(parameter.name) &&
                        ts.isIdentifier(receiver.expression) && receiver.expression.text === parameter.name.text) {
                      field = directFieldNames.get(receiver.name.text);
                    }
                  }
                  if (field) collector.addUse({ owner: boundary.owner, port: field.portId, sourceSymbol: symbol.id,
                    site: collector.location(file, candidate), kind: "invocation", context, status: "observed" });
                }
                ts.forEachChild(candidate, visitFieldUse);
              };
              visitFieldUse(body);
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

export function collectUiBindings(collector: PortAdapterFactCollector): void {
  for (const file of collector.files) {
    const node = collector.nodeForFile(file);
    if (!node || node.role !== "ui") continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const visit = (current: ts.Node) => {
      if (ts.isCallExpression(current) && ts.isIdentifier(current.expression)) {
        const origin = importOrigin(collector, module, current.expression.text, current.expression);
        const resolved = targetFunction(collector, origin, APP_NODE);
        if (resolved && !collector.boundary(resolved.origin.file, PORT_NODE)) {
          const app = collector.addSymbol(resolved.boundary.owner, resolved.origin.file, resolved.origin.name, "application-entry", resolved.origin.declaration);
          const containing = enclosingFunction(current) ?? module.sourceFile;
          const source = sourceSymbol(collector, file, containing, "inbound-adapter", `<binding@${collector.location(file, current).line}>`);
          collector.addRelation("binding", source.id, app.id, collector.location(file, current), "direct-ui-application-call");
        } else if ((origin.status === "missing" || origin.status === "unknown" && origin.reason !== "external-module") &&
          origin.imported && isLocalSpecifier(collector, module, origin.imported.from)) {
          collector.addUnknown(file, current, "unresolved-ui-application-binding", { reasonDetail: origin.reason ?? "missing-export" });
        }
      }
      ts.forEachChild(current, visit);
    };
    visit(module.sourceFile);
  }
}

export function isLocalSpecifier(collector: PortAdapterFactCollector, module: ModuleRecords, specifier: string): boolean {
  if (typeof specifier !== "string") return false;
  if (specifier.startsWith(".") || specifier.startsWith("#")) return true;
  return collector.resolveSpecifier(module.file, specifier).reason !== "external-module";
}
