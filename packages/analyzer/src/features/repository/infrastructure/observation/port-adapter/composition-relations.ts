import ts from "typescript";

import type { PortAdapterBinding } from "#src/features/architecture/index.js";
import { returnedExpressions, staticName } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";
import { normalizeReferences } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { PortAdapterFactCollector } from "#src/features/repository/infrastructure/observation/port-adapter/collector.js";
import type { CompositionEntry, BoundaryNode, AdapterPoint } from "#src/features/repository/infrastructure/observation/port-adapter/collector.types.js";
import type { ModuleRecords } from "#src/features/repository/infrastructure/observation/port-adapter/modules.types.js";
import {
  explicitPort, dependencyPortFields,
  applicationPortParameterBindings, unwrap, callableDeclaration, matchesPort, enclosingFunction,
  absentValue, callablePortMember, objectPropertyValues, forwardedPort, unwrapAdapterValue, hasShadowedTypeReference,
} from "#src/features/repository/infrastructure/observation/port-adapter/port-resolution.js";
import type { Origin, Slot, Value } from "#src/features/repository/infrastructure/observation/port-adapter/port-resolution.types.js";
import {
  PORT_NODE, APP_NODE, COMPOSITION_NODE, functionLabel,
  importOrigin, callableOrigin, targetFunction, sourceSymbol, isLocalSpecifier,
} from "#src/features/repository/infrastructure/observation/port-adapter/relations.js";
import { assignmentNames, bindingWritten, immutableInitializer, lexicalBinding } from "#src/features/repository/infrastructure/observation/port-adapter/value-bindings.js";

type Points = Map<string, AdapterPoint>;
type Evidence = { status: "unknown" | "missing"; candidate?: never } |
  { status: "bound" | "mismatched"; candidate: PortAdapterBinding["candidates"][number] };
interface EvidenceContext { points: Points; slot: Slot; owner: string }
interface EvidenceOptions { factories?: Set<ts.Node>; includeOptional?: boolean; awaited?: boolean }
interface CallContext { composition: string; operation: string; entries: string[]; origin: Origin; owner: string; points: Points }

const ADAPTER_NODE = "feature.adapters-dir";
const INFRASTRUCTURE_NODE = "feature.infrastructure";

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
