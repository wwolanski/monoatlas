import ts from "typescript";

import type { PortAdapterBinding } from "#src/features/architecture/index.js";
import { returnedExpressions, staticName } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";
import { normalizeReferences, type PortAdapterFactCollector } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { CompositionEntry, BoundaryNode, AdapterPoint } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import { moduleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";
import type { ModuleRecords, ImportedName, ExportResolution } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";
import { assignmentNames, bindingWritten, immutableInitializer, lexicalBinding } from "#src/features/repository/infrastructure/observation/port-adapter/value-bindings.js";

type Origin = (ExportResolution | { status: "shadowed" | "type-only"; reason?: never }) &
  { imported?: ImportedName; targetFile?: string };
type Points = Map<string, AdapterPoint>;
interface Slot { portId: string; member?: string }
interface Field extends Slot { name: string; optional: boolean }
interface PortOptions { expected?: Slot; seen?: Set<string> }
type InterfaceSources = Map<ts.InterfaceDeclaration, ModuleRecords | null>;
type Value = ts.Expression | null | undefined;
type Evidence = { status: "unknown" | "missing"; candidate?: never } |
  { status: "bound" | "mismatched"; candidate: PortAdapterBinding["candidates"][number] };
interface EvidenceContext { points: Points; slot: Slot; owner: string }
interface EvidenceOptions { factories?: Set<ts.Node>; includeOptional?: boolean; awaited?: boolean }
interface CallContext { composition: string; operation: string; entries: string[]; origin: Origin; owner: string; points: Points }

const PORT_NODE = "feature.ports-dir";
const ADAPTER_NODE = "feature.adapters-dir";
const INFRASTRUCTURE_NODE = "feature.infrastructure";
const APP_NODE = "feature.application";
const COMPOSITION_NODE = "feature.composition";

function functionLabel(node: ts.Node, sourceFile: ts.SourceFile) {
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

function enclosingFunction(node: ts.Node) {
  let current = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isFunctionLike(current)) return current;
    current = current.parent;
  }
  return null;
}

function importOrigin(collector: PortAdapterFactCollector, module: ModuleRecords, localName: string, referenceNode: ts.Identifier): Origin {
  const imported = moduleRecords(module).imports.get(localName);
  if (imported && referenceNode && lexicalBinding(module, referenceNode)) return { status: "shadowed", imported };
  if (!imported) return { status: "missing" };
  if (imported.typeOnly) return { status: "type-only", imported };
  const target = collector.resolveSpecifier(module.file, imported.from);
  if (target.file === null) return { status: "unknown", reason: target.reason, imported };
  const origin = collector.resolveExport(collector.loadFile(target.file), imported.name);
  return { ...origin, imported, targetFile: target.file };
}

function callableOrigin(collector: PortAdapterFactCollector, module: ModuleRecords, expression: ts.Expression, seen: Set<string> = new Set()): Origin {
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

function targetFunction(collector: PortAdapterFactCollector, origin: Origin, nodeId: string) {
  if (origin.status !== "resolved" || !origin.declaration) return null;
  const boundary = collector.boundary(origin.file, nodeId);
  if (!boundary) return null;
  return { boundary, origin };
}

function sourceSymbol(collector: PortAdapterFactCollector, file: string, node: ts.Node, responsibility: string, fallback: string) {
  const module = collector.loadFile(file);
  const name = functionLabel(node, module!.sourceFile) ?? fallback;
  return collector.addSymbol(collector.nodeForFile(file)?.owner ?? "repository", file, name, responsibility, node);
}

function localPortTargets(collector: PortAdapterFactCollector, module: ModuleRecords, typeNodes: ts.TypeNode[], owner: string) {
  const resolved = collector.collectTypeTargets(module, typeNodes, owner);
  const directional = collector.hasDirectionalPorts(owner);
  return {
    ...resolved,
    targets: resolved.targets.filter((target): target is typeof target & { symbol: NonNullable<typeof target.symbol> } => Boolean( target.isPort && target.sameOwner && target.symbol &&
      (target.direction === "out" || !directional && target.direction === null))),
  };
}

// A component may call source.clear() or source[action](). Both forms need
// the same owned port on every branch and a statically callable operation.
function collectPortMemberUses(collector: PortAdapterFactCollector, module: ModuleRecords, owner: string, ui: boolean): void {
  const contracts = new Map(collector.portContracts.filter((item) => item.owner === owner && item.status === "operational")
    .map((item) => [item.id, item]));
  if (!contracts.size) return;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && (ts.isElementAccessExpression(node.expression) ||
        ui && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression))) {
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
        if (!ts.isIdentifier(current)) return null;
        const binding = lexicalBinding(module, current);
        if (!binding || seen.has(binding) || bindingWritten(module, module.sourceFile, binding, current.text)) return null;
        const next = new Set(seen).add(binding);
        if (ts.isVariableDeclaration(binding)) {
          const initializer = immutableInitializer(binding, current, module.sourceFile);
          return initializer ? portOf(initializer, next) : null;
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
  let declaration = origin.declaration;
  if (ts.isTypeAliasDeclaration(declaration)) declaration = declaration.type;
  if (!ts.isInterfaceDeclaration(declaration) && !ts.isTypeLiteralNode(declaration)) return null;
  const members = declaration.members.filter((member) => member.name && staticName(member.name) === name);
  if (members.length !== 1) return members.length === 0 ? false : null;
  const member = members[0];
  if (ts.isMethodSignature(member)) return true;
  if (ts.isPropertySignature(member) && member.type) return collector.callableTypeStatus(origin.file, member.type);
  return false;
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
            const localFields = new Map<string, Field>();
            if (ts.isObjectBindingPattern(parameter.name)) {
              for (const element of parameter.name.elements) {
                const fieldName = staticName(element.propertyName ?? element.name);
                const localName = staticName(element.name);
                const field = fieldName && directFieldNames.get(fieldName);
                if (field && localName) localFields.set(localName, field);
              }
            }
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

function isLocalSpecifier(collector: PortAdapterFactCollector, module: ModuleRecords, specifier: string) {
  if (typeof specifier !== "string") return false;
  if (specifier.startsWith(".") || specifier.startsWith("#")) return true;
  return collector.resolveSpecifier(module.file, specifier).reason !== "external-module";
}

function adapterPointForOrigin(collector: PortAdapterFactCollector, origin: Origin, points: Points) {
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

function applicationEntryForOrigin(collector: PortAdapterFactCollector, origin: Origin) {
  const resolved = targetFunction(collector, origin, APP_NODE);
  if (!resolved || origin.status !== "resolved" || collector.boundary(origin.file, PORT_NODE)) return null;
  return collector.addSymbol(resolved.boundary.owner, origin.file, origin.name, "application-entry", origin.declaration).id;
}

function hasActiveQueryIntegration(collector: PortAdapterFactCollector, boundary: BoundaryNode) {
  const references = normalizeReferences(collector.references);
  return references.some((reference) => {
    const ownsComposition = reference?.nodes?.some((node) => node.owner === boundary.owner && node.nodeId === COMPOSITION_NODE);
    const query = reference?.decisionRecord?.some((record) => record.id === "server-cache-library" &&
      record.value === "tanstack-query" && record.active === true);
    const cacheEnabled = reference?.extensionRecord?.some((record) => record.id === "server-cache" && record.enabled === true);
    return ownsComposition && query && cacheEnabled;
  });
}

function directMutationCallbackCall(call: ts.CallExpression) {
  const options = unwrap(call.arguments[0]);
  if (!options || !ts.isObjectLiteralExpression(options)) return null;
  const mutationFn = options.properties.find((property) =>
    ts.isPropertyAssignment(property) && staticName(property.name) === "mutationFn");
  if (!mutationFn || !ts.isPropertyAssignment(mutationFn)) return null;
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

function queryMutationApplication(collector: PortAdapterFactCollector, module: ModuleRecords, call: ts.CallExpression, owner: string) {
  if (!ts.isIdentifier(call.expression)) return null;
  const hook = importOrigin(collector, module, call.expression.text, call.expression);
  if (hook.status === "shadowed" || hook.imported?.typeOnly || hook.imported?.from !== "@tanstack/react-query" ||
    hook.imported.name !== "useMutation") return null;
  const applicationCall = directMutationCallbackCall(call);
  if (!applicationCall || !ts.isIdentifier(applicationCall.expression)) return null;
  const origin = importOrigin(collector, module, applicationCall.expression.text, applicationCall.expression);
  const entryId = applicationEntryForOrigin(collector, origin);
  return entryId?.startsWith(`${owner}::`) ? { applicationCall, entryId } : null;
}

const matchesPort = (port: Slot | null, expected: Slot): port is Slot => port?.portId === expected.portId && port.member === expected.member;

function intersectionComponents(type: ts.TypeNode): ts.TypeNode[] {
  while (ts.isParenthesizedTypeNode(type)) type = type.type;
  return ts.isIntersectionTypeNode(type) ? type.types.flatMap(intersectionComponents) : [type];
}

function explicitPort(collector: PortAdapterFactCollector, module: ModuleRecords, type: ts.TypeNode | undefined, owner: string, options: PortOptions = {}): Slot | null {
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

function dependencyPortFields(collector: PortAdapterFactCollector, module: ModuleRecords, typeNodes: ts.TypeNode[], owner: string, options?: PortOptions) {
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

function applicationPortParameterBindings(collector: PortAdapterFactCollector, origin: Origin, owner: string) {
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

function unwrap(expression: ts.Expression) {
  let current = expression;
  while (current && (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current))) {
    current = current.expression;
  }
  return current;
}

function unwrapAdapterValue(expression: ts.Expression) {
  let current = unwrap(expression);
  while (current && ts.isAwaitExpression(current)) current = unwrap(current.expression);
  return current;
}

function absentValue(module: ModuleRecords, node: ts.Expression) {
  return node?.kind === ts.SyntaxKind.NullKeyword || node && ts.isIdentifier(node) && node.text === "undefined" &&
    !moduleRecords(module).imports.has(node.text) && !lexicalBinding(module, node);
}

function callablePortMember(collector: PortAdapterFactCollector, portId: string, memberName: string) {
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

function objectPropertyValues(expression: ts.Expression, name: string, module: ModuleRecords, seen: Set<string> = new Set()): Value[] {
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

function hasShadowedTypeReference(module: ModuleRecords, node: ts.Node): boolean {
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

function forwardedPort(collector: PortAdapterFactCollector, module: ModuleRecords, node: ts.Expression, owner: string, includeOptional: boolean | undefined, expected: Slot) {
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

function callableDeclaration(declaration: ts.Node) {
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  const raw = ts.isVariableDeclaration(declaration) && declaration.initializer && unwrap(declaration.initializer);
  return raw && (ts.isArrowFunction(raw) || ts.isFunctionExpression(raw)) ? raw : null;
}

function isPromiseType(type: ts.TypeNode | undefined): type is ts.TypeReferenceNode & { typeArguments: ts.NodeArray<ts.TypeNode> } {
  return !!type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) &&
    type.typeName.text === "Promise" && type.typeArguments?.length === 1;
}

function returnsPromise(signature: ReturnType<typeof callableDeclaration>) {
  return isPromiseType(signature?.type) ||
    signature?.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword);
}

function compositionProvider(collector: PortAdapterFactCollector, origin: Extract<Origin, { status: "resolved" }>,
  slot: Slot, owner: string, invoked: boolean, awaited?: boolean): Evidence | null {
  if (origin.typeOnly || collector.boundary(origin.file, COMPOSITION_NODE)?.owner !== owner) return null;
  const { declaration, name } = origin;
  const module = collector.resolvedModule(origin.file);
  const signature = callableDeclaration(declaration);
  if (!signature?.body || signature.typeParameters?.length ||
      bindingWritten(module, module.sourceFile, declaration, name)) return null;
  let annotation: ts.TypeNode | undefined;
  if (ts.isVariableDeclaration(declaration)) {
    if (!ts.isIdentifier(declaration.name) || !ts.isVariableDeclarationList(declaration.parent) ||
        !(declaration.parent.flags & ts.NodeFlags.Const)) return null;
    let initializer = declaration.initializer;
    while (initializer && ts.isParenthesizedExpression(initializer)) initializer = initializer.expression;
    if (initializer !== signature) return null;
    annotation = declaration.type;
  } else if (module.sourceFile.statements.some(statement => ts.isFunctionDeclaration(statement) &&
      statement.name?.text === name && !statement.body)) {
    return null;
  }
  const valuePort = explicitPort(collector, module, annotation, owner);
  if (invoked ? valuePort : !valuePort) return null;
  const resultType = awaited && isPromiseType(signature.type) ? signature.type.typeArguments[0] : signature.type;
  const type = invoked ? resultType : annotation;
  if (!type || hasShadowedTypeReference(module, type)) return null;
  const port = invoked ? explicitPort(collector, module, resultType, owner) : valuePort;
  if (!matchesPort(port, slot)) return null;
  // Graph symbol IDs use the declaration name within a file. Ambiguous local
  // names cannot identify a composition provider in that representation.
  const conflicting = (node: ts.Node): boolean => {
    if (node !== declaration && ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ||
        ts.isVariableDeclaration(node) && callableDeclaration(node)) && node.name && staticName(node.name) === name)) return true;
    return ts.forEachChild(node, child => conflicting(child) || undefined) ?? false;
  };
  if (conflicting(module.sourceFile)) return null;
  const symbol = collector.addSymbol(owner, origin.file, name, "composition", declaration);
  const location = collector.location(origin.file, declaration);
  collector.symbols.set(symbol.id, { ...symbol, location });
  return { status: "bound", candidate: { kind: "composition", symbolId: symbol.id, location } };
}

function providerValue(collector: PortAdapterFactCollector, module: ModuleRecords, node: ts.Expression, points: Points, slot: Slot, owner: string, awaited?: boolean): Evidence | null {
  if (ts.isCallExpression(node) && node.questionDotToken) return null;
  const reference = ts.isCallExpression(node) && !node.questionDotToken ? node.expression : node;
  const origin = callableOrigin(collector, module, reference);
  if (origin.status !== "resolved") return null;
  const { declaration } = origin;
  const signature = callableDeclaration(declaration);
  const invoked = node !== reference;
  if (invoked && returnsPromise(signature) && !awaited) return null;
  const location = collector.location(module.file, node);
  const pointId = adapterPointForOrigin(collector, origin, points);
  if (!pointId) {
    if (collector.boundary(origin.file, COMPOSITION_NODE)) {
      return compositionProvider(collector, origin, slot, owner, invoked, awaited);
    }
    if (!invoked || !signature?.type || collector.boundary(origin.file, APP_NODE)?.owner !== owner ||
        collector.boundary(origin.file, PORT_NODE)) return null;
    const type = awaited && isPromiseType(signature.type) ? signature.type.typeArguments[0] : signature.type;
    const output = explicitPort(collector, collector.resolvedModule(origin.file), type, owner);
    if (output?.portId !== slot.portId || output.member) return null;
    return { status: "bound", candidate: { kind: "application", symbolId: applicationEntryForOrigin(collector, origin)!, location } };
  }
  const initializer = ts.isVariableDeclaration(declaration) && declaration.initializer;
  // A factory's return annotation describes the produced port, not the factory value.
  const annotation = ts.isVariableDeclaration(declaration) &&
    (declaration.type ?? (initializer && ts.isSatisfiesExpression(initializer) ? initializer.type : null));
  const annotatedValue = signature && annotation &&
    explicitPort(collector, collector.resolvedModule(origin.file), annotation, owner);
  if (invoked ? !signature || annotatedValue : signature && !annotatedValue) return null;
  const point = points.get(pointId);
  if (!point || point.status !== "declared" || point.direction === "in") return null;
  return { status: point.ports.includes(slot.portId) ? "bound" : "mismatched",
    candidate: { kind: "adapter", symbolId: pointId, location } };
}

function typedCompositionObject(collector: PortAdapterFactCollector, module: ModuleRecords, binding: ts.VariableDeclaration,
  slot: Slot, owner: string): Evidence | null {
  if (!ts.isIdentifier(binding.name) || !binding.type || !binding.initializer ||
    !ts.isObjectLiteralExpression(unwrap(binding.initializer)) || !collector.boundary(module.file, COMPOSITION_NODE)) return null;
  const declared = explicitPort(collector, module, binding.type, owner, { expected: slot });
  if (!matchesPort(declared, slot)) return null;
  const symbol = collector.addSymbol(owner, module.file, binding.name.text, "composition", binding);
  return { status: "bound", candidate: { kind: "composition", symbolId: symbol.id, location: symbol.location } };
}

function returnedPropertyEvidence(collector: PortAdapterFactCollector, module: ModuleRecords, expression: Value, name: string, context: EvidenceContext, factories: Set<ts.Node> = new Set(), awaited = false): Evidence[] {
  const node = expression && unwrap(expression);
  const { points, slot, owner } = context;
  const unknown: Evidence[] = [{ status: "unknown" }];
  const trace = (value: Value) => returnedPropertyEvidence(collector, module, value, name, context, factories, awaited);
  if (!node) return unknown;
  if (ts.isAwaitExpression(node)) return returnedPropertyEvidence(collector, module, node.expression, name, context, factories, true);
  if (ts.isIdentifier(node)) {
    const binding = lexicalBinding(module, node);
    const initializer = immutableInitializer(binding, node, module.sourceFile);
    const scope = enclosingFunction(node) ?? module.sourceFile;
    return initializer && !assignmentNames(scope).has(node.text) ? trace(initializer) : unknown;
  }
  if (ts.isObjectLiteralExpression(node)) {
    return objectPropertyValues(node, name, module).flatMap((value) => {
      if (value === null) return [{ status: "missing" }];
      return compositionValueEvidence(collector, module, value, points, slot, owner, { factories })
        .map((item) => factories.size && item.candidate?.kind === "forwarded" ? { status: "unknown" } : item);
    });
  }
  if (ts.isConditionalExpression(node)) {
    const alternatives = node.condition.kind === ts.SyntaxKind.TrueKeyword ? [node.whenTrue]
      : node.condition.kind === ts.SyntaxKind.FalseKeyword ? [node.whenFalse] : [node.whenTrue, node.whenFalse];
    return alternatives.flatMap(trace);
  }
  if (!ts.isCallExpression(node) || node.questionDotToken) return unknown;
  const origin = callableOrigin(collector, module, node.expression);
  if (origin.status !== "resolved" || collector.boundary(origin.file, COMPOSITION_NODE)?.owner !== owner ||
      factories.has(origin.declaration)) return unknown;
  const signature = callableDeclaration(origin.declaration);
  if (!signature?.type || !signature.body || returnsPromise(signature) && !awaited) return unknown;
  const targetModule = collector.resolvedModule(origin.file);
  const type = awaited && isPromiseType(signature.type) ? signature.type.typeArguments[0] : signature.type;
  const field = dependencyPortFields(collector, targetModule, [type], owner).find((candidate) =>
    candidate.name === name && !candidate.optional && candidate.portId === slot.portId && candidate.member === slot.member);
  if (!field) return unknown;
  const returned = returnedExpressions(signature.body);
  const next = new Set(factories).add(origin.declaration);
  return returned.length ? returned.flatMap((value) => returnedPropertyEvidence(collector, targetModule, value, name, context, next, awaited)) : unknown;
}

function compositionValueEvidence(collector: PortAdapterFactCollector, module: ModuleRecords, expression: Value, points: Points, slot: Slot, owner: string, options: EvidenceOptions = {}): Evidence[] {
  const node = expression && unwrap(expression);
  if (!node) return [{ status: "unknown" }];
  if (ts.isAwaitExpression(node)) {
    return compositionValueEvidence(collector, module, node.expression, points, slot, owner, { ...options, awaited: true });
  }
  if (ts.isIdentifier(node)) {
    const binding = lexicalBinding(module, node);
    const initializer = immutableInitializer(binding, node, module.sourceFile);
    if (initializer) {
      if (bindingWritten(module, module.sourceFile, binding!, node.text)) return [{ status: "unknown" }];
      if (binding && ts.isVariableDeclaration(binding)) {
        const typed = typedCompositionObject(collector, module, binding, slot, owner);
        if (typed) return [typed];
      }
      if (!slot.member) {
        const provider = providerValue(collector, module, node, points, slot, owner, options.awaited);
        if (provider?.candidate?.kind === "composition") return [provider];
      }
      return compositionValueEvidence(collector, module, initializer, points, slot, owner, options);
    }
  }
  if (ts.isConditionalExpression(node)) {
    if (node.condition.kind === ts.SyntaxKind.TrueKeyword || node.condition.kind === ts.SyntaxKind.FalseKeyword) {
      return compositionValueEvidence(collector, module,
        node.condition.kind === ts.SyntaxKind.TrueKeyword ? node.whenTrue : node.whenFalse, points, slot, owner, options);
    }
    return [node.whenTrue, node.whenFalse].flatMap((branch) =>
      compositionValueEvidence(collector, module, branch, points, slot, owner, options));
  }
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
    const left = unwrapAdapterValue(node.left);
    const alternatives = absentValue(module, left) ? [node.right] : [node.left, node.right];
    return alternatives.flatMap((branch) =>
      compositionValueEvidence(collector, module, branch, points, slot, owner, {
        ...options, includeOptional: branch === node.left,
      }));
  }
  if (absentValue(module, node)) return [{ status: "missing" }];
  const forwarded = forwardedPort(collector, module, node, owner, options.includeOptional, slot);
  if (matchesPort(forwarded, slot)) {
    return [{ status: "bound", candidate: { kind: "forwarded", symbolId: forwarded.portId,
      location: collector.location(module.file, node) } }];
  }
  if (slot.member && ts.isPropertyAccessExpression(node) && !node.questionDotToken &&
      node.name.text === slot.member && callablePortMember(collector, slot.portId, slot.member)) {
    return compositionValueEvidence(collector, module, node.expression, points, { portId: slot.portId }, owner, options);
  }
  if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
    const evidence = returnedPropertyEvidence(collector, module, node.expression, node.name.text, { points, slot, owner }, options.factories);
    if (evidence.some((item) => item.status !== "unknown")) return evidence;
  }
  if (slot.member) return [{ status: "unknown" }];
  return [providerValue(collector, module, node, points, slot, owner, options.awaited) ?? { status: "unknown" }];
}

function compositionAdapterPoints(collector: PortAdapterFactCollector) {
  const points = new Map(collector.adapterPoints.map((point) => [point.symbolId, point]));
  const implementations = new Map<string, Set<string>>();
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
    const symbol = collector.symbols.get(symbolId)!;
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

function compositionExports(collector: PortAdapterFactCollector, module: ModuleRecords, owner: string) {
  const declarations = new Map<ts.Node, CompositionEntry[]>();
  for (const [name, entry] of module.exportEntries) {
    if (name === "default" || entry.typeOnly) continue;
    const origin = collector.resolveExport(module, name);
    if (origin.status !== "resolved" || origin.file !== module.file) continue;
    const declaration = origin.declaration;
    let scope;
    if (ts.isFunctionDeclaration(declaration) && declaration.body) {
      scope = declaration;
    } else if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const initializer = unwrapAdapterValue(declaration.initializer);
      if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) scope = initializer;
      if (ts.isCallExpression(initializer)) scope = declaration;
    }
    if (!scope) continue;
    const observed = { owner, name, location: collector.location(module.file, declaration) };
    declarations.set(scope, [...(declarations.get(scope) ?? []), observed]);
    collector.compositionEntries.push(observed);
  }
  return declarations;
}

function sourceExports(declarations: Map<ts.Node, CompositionEntry[]>, node: ts.Node) {
  for (let current = node.parent; current; current = current.parent) {
    const names = declarations.get(current);
    if (names) return names;
    if (ts.isFunctionLike(current)) break;
  }
  return [];
}

function recordCompositionBindings(collector: PortAdapterFactCollector, module: ModuleRecords, call: ts.CallExpression, context: CallContext) {
  const { composition, operation, entries, origin, owner, points } = context;
  const expected = applicationPortParameterBindings(collector, origin, owner);
  const spread = call.arguments.findIndex(ts.isSpreadElement);
  for (const slot of expected.parameters) {
    const { index, name, portId } = slot;
    const argument = call.arguments[index];
    const shifted = spread !== -1 && index >= spread;
    const values = shifted ? [undefined] : !argument ? [null] : name
      ? objectPropertyValues(argument, name, module) : [argument];
    for (const value of values) {
      let evidence: Evidence[] = [];
      let status: PortAdapterBinding["status"];
      let reason;
      if (shifted || value === undefined) {
        status = "unknown";
        reason = shifted ? "An argument spread prevents locating the port input." :
          "The dependency object does not expose a statically identifiable field.";
      } else if (value === null) {
        status = "missing";
        reason = !argument ? "The required port argument is omitted." : "The required port field is absent from a dependency branch.";
      } else {
        evidence = compositionValueEvidence(collector, module, value, points, slot, owner);
        status = evidence.every((item) => item.status === "bound") ? "bound" :
          evidence.some((item) => item.status === "missing") ? "missing" :
            evidence.some((item) => item.status === "mismatched") ? "mismatched" : "unknown";
        if (status === "unknown") reason = "The required port could not be established for this source variant.";
        if (status === "mismatched") reason = "The selected adapter declares a different port.";
        if (status === "missing") reason = "A source variant supplies a null or undefined value for the required port.";
      }
      const location = collector.location(module.file, value || argument || call);
      collector.bindings.push({
        owner, composition, operation, entries, parameter: index, ...(name ? { dependency: name } : {}),
        ports: [portId], location, status, candidates: evidence.flatMap(({ candidate }) => candidate ? [candidate] : []),
        ...(reason ? { reason } : {}),
      });
      for (const item of evidence) {
        if (item.status !== "bound") continue;
        const { kind } = item.candidate;
        const prefix = {
          adapter: "passes-adapter",
          application: "passes-application-provider",
          composition: "passes-composition-provider",
          forwarded: "forwards-port-input",
        }[kind];
        collector.addRelation("composition", composition, operation, location, `${prefix}:${item.candidate.symbolId}`);
      }
      if (status === "unknown") {
        collector.addUnknown(module.file, value || argument || call, "unsupported-or-dynamic-composition-binding", {
          owner, entries, targetId: operation, parameter: index, ...(name ? { dependency: name } : {}), reasonDetail: reason,
        });
      }
    }
  }
  if (expected.unresolved) {
    collector.addUnknown(module.file, call, "unresolved-composition-target-ports", {
      owner, entries, targetId: operation, reasonDetail: expected.unresolved,
    });
  }
}

export function collectCompositionRelations(collector: PortAdapterFactCollector): void {
  const points = compositionAdapterPoints(collector);
  for (const file of collector.files) {
    const boundary = collector.boundary(file, COMPOSITION_NODE);
    if (!boundary) continue;
    const module = collector.loadFile(file);
    if (!module) continue;
    const owner = boundary.owner;
    const declarations = compositionExports(collector, module, owner);
    const queryIntegrationActive = hasActiveQueryIntegration(collector, boundary);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && (ts.isIdentifier(node.expression) || ts.isPropertyAccessExpression(node.expression))) {
        const sourceEntries = sourceExports(declarations, node);
        const entries = sourceEntries.map(({ name }) => name);
        const origin = callableOrigin(collector, module, node.expression);
        if (queryIntegrationActive) {
          const queryBinding = queryMutationApplication(collector, module, node, owner);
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
        if (pointId || entryId) {
          const composition = sourceSymbol(collector, file, node, "composition", entries[0] ?? "<module>").id;
          const location = collector.location(file, node);
          if (pointId) collector.addRelation("composition", composition, pointId, location, "direct-adapter-factory-call");
          if (entryId) {
            collector.addRelation("composition", composition, entryId, location, "direct-application-factory-call");
            if (!node.questionDotToken) {
              for (const entry of sourceEntries) entry.hasApplicationCall = true;
              recordCompositionBindings(collector, module, node, { composition, operation: entryId, entries, origin, owner, points });
            } else {
              collector.addUnknown(file, node, "unsupported-optional-composition-call", { owner, entries });
            }
          }
        } else if (origin.status === "unknown" && origin.imported && isLocalSpecifier(collector, module, origin.imported.from)) {
          collector.addUnknown(file, node, "unresolved-composition-call", { owner, entries, reasonDetail: origin.reason });
        } else if (origin.status === "shadowed" && origin.imported) {
          collector.addUnknown(file, node, "shadowed-composition-call", { owner, entries });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(module.sourceFile);
  }
}
