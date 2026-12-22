import path from "node:path";

import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { createBrowserEffectOrigin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/browser-effect-origin.js";
import { bindingName, propertyName, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import { createUiImportResolution, createUiStaticImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-static-imports.js";
import type { Context, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";


type Input = Node | null | undefined;

interface Scope { owner: string; paths: string[]; excludedPaths?: string[] }
interface Projected<T> { decision: T; scope: Scope[] }
const optionSchema = [{ type: "object", additionalProperties: true }] as const;
function inPaths(file: string, paths: readonly string[]): boolean {
  return paths.some(candidate => candidate === "." || file === candidate || file.startsWith(`${candidate.replace(/\/$/, "")}/`));
}
function activeScope(context: Context, scope: Scope[]): Scope | undefined {
  const file = path.relative(context.cwd ?? process.cwd(), context.physicalFilename ?? context.filename).split(path.sep).join("/");
  return scope.find(item => inPaths(file, item.paths) && !inPaths(file, item.excludedPaths ?? []));
}
function isAllowed(context: Context, scope: Scope | undefined, allowed: Scope[]): boolean {
  if (!scope) return false;
  const file = path.relative(context.cwd ?? process.cwd(), context.physicalFilename ?? context.filename).split(path.sep).join("/");
  return allowed.some(item => item.owner === scope.owner && inPaths(file, item.paths));
}

/** Resolve only unmodified const bindings, respecting lexical shadowing. */
function initializer(context: Context, node: Input): Input {
  node = unwrap(node);
  if (node?.type !== AST_NODE_TYPES.Identifier) return null;
  const variable = variableFor(node, context);
  const definition = variable?.defs[0];
  if (definition?.type !== TSESLint.Scope.DefinitionType.Variable || definition.parent.kind !== "const" ||
      definition.node.id.type !== AST_NODE_TYPES.Identifier || variable?.references.some(ref => ref.isWrite() && !ref.init)) return null;
  return definition.node.init;
}

function imported(context: Context, node: Input): { module: string; name: string } | null {
  node = unwrap(node);
  if (node?.type !== AST_NODE_TYPES.Identifier) return null;
  const def = variableFor(node, context)?.defs[0];
  if (def?.type !== TSESLint.Scope.DefinitionType.ImportBinding || def.parent.type !== AST_NODE_TYPES.ImportDeclaration || def.parent.source.type !== AST_NODE_TYPES.Literal || typeof def.parent.source.value !== "string" || def.parent.importKind === "type") return null;
  const spec = def.node;
  if (spec.type === AST_NODE_TYPES.ImportSpecifier && spec.importKind !== "type") return { module: def.parent.source.value, name: spec.imported.type === AST_NODE_TYPES.Identifier ? spec.imported.name : String(spec.imported.value) };
  if (spec.type === AST_NODE_TYPES.ImportDefaultSpecifier) return { module: def.parent.source.value, name: "default" };
  if (spec.type === AST_NODE_TYPES.ImportNamespaceSpecifier) return { module: def.parent.source.value, name: "*" };
  return null;
}

function origin(context: Context, node: Input, seen = new Set<Node>()): string[] | null {
  node = unwrap(node);
  if (!node || seen.has(node)) return null;
  seen.add(node);
  if (node.type === AST_NODE_TYPES.Identifier) {
    const variable = variableFor(node, context);
    if (!variable || variable.defs.length === 0) return [node.name];
    const def = variable?.defs[0];
    const resolver = createBrowserEffectOrigin(context);
    if (def?.type === TSESLint.Scope.DefinitionType.Variable && def.parent.kind === "const" && !resolver.reassigned(variable) && def.node.init) {
      const base = origin(context, def.node.init, seen);
      const parts = resolver.bindingPath(def.node.id, node.name);
      return base && parts ? [...base, ...parts] : null;
    }
    return null;
  }
  if (node.type === AST_NODE_TYPES.MemberExpression) {
    const name = propertyName(node);
    const base = origin(context, node.object, seen);
    return name !== null && base ? [...base, name] : null;
  }
  return null;
}

function globalPath(context: Context, node: Input): string | null {
  const parts = origin(context, node);
  if (!parts) return null;
  if (["window", "globalThis"].includes(parts[0])) parts.shift();
  return parts.join(".");
}

function moduleExport(context: Context, node: Input, seen = new Set<Node>()): boolean {
  node = unwrap(node);
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (node.type === AST_NODE_TYPES.Identifier) {
    const init = initializer(context, node);
    if (init) return moduleExport(context, init, seen);
    const variable = variableFor(node, context);
    const def = variable?.defs[0];
    const resolver = createBrowserEffectOrigin(context);
    if (def?.type !== TSESLint.Scope.DefinitionType.Variable || def.parent.kind !== "const" || resolver.reassigned(variable) || !def.node.init) return false;
    const parts = resolver.bindingPath(def.node.id, node.name);
    const imp = imported(context, def.node.init);
    return parts?.length === 1 && !!imp && imp.name === "default" && /\.module\.css$/i.test(imp.module);
  }
  if (node.type !== AST_NODE_TYPES.MemberExpression || propertyName(node) === null) return false;
  let object: Input = node.object;
  const aliases = new Set<Node>();
  while (object?.type === AST_NODE_TYPES.Identifier && !aliases.has(object)) {
    aliases.add(object);
    const source = imported(context, object);
    if (source) return source.name === "default" && /\.module\.css$/i.test(source.module);
    object = initializer(context, object);
  }
  return false;
}

function selectorContainsModule(context: Context, node: Input, seen = new Set<Node>()): boolean {
  node = unwrap(node);
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (moduleExport(context, node)) return true;
  if (node.type === AST_NODE_TYPES.Identifier) return selectorContainsModule(context, initializer(context, node), seen);
  if (node.type === AST_NODE_TYPES.TemplateLiteral) return node.expressions.every(item => selectorContainsModule(context, item, new Set(seen)) || staticStrings(context, item).length > 0) && node.expressions.some(item => selectorContainsModule(context, item, new Set(seen)));
  if (node.type === AST_NODE_TYPES.BinaryExpression && node.operator === "+") {
    const left = selectorContainsModule(context, node.left, new Set(seen));
    const right = selectorContainsModule(context, node.right, new Set(seen));
    return (left || right) && (left || staticStrings(context, node.left).length > 0) && (right || staticStrings(context, node.right).length > 0);
  }
  return false;
}

function domReceiver(context: Context, node: Input, seen = new Set<Node>()): boolean {
  node = unwrap(node);
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (globalPath(context, node) === "document") return true;
  if (node.type === AST_NODE_TYPES.Identifier) return domReceiver(context, initializer(context, node), seen);
  if (node.type === AST_NODE_TYPES.CallExpression && node.callee.type === AST_NODE_TYPES.MemberExpression && ["querySelector", "closest", "getElementById", "createElement"].includes(propertyName(node.callee) ?? "")) return domReceiver(context, node.callee.object, seen);
  if (node.type === AST_NODE_TYPES.MemberExpression && propertyName(node) === "current") {
    const init = initializer(context, node.object);
    if (init?.type !== AST_NODE_TYPES.CallExpression) return false;
    const imp = imported(context, init.callee);
    const namespace = init.callee.type === AST_NODE_TYPES.MemberExpression ? imported(context, init.callee.object) : null;
    if (!(imp?.module === "react" && imp.name === "useRef") && !(namespace?.module === "react" && namespace.name === "*" && init.callee.type === AST_NODE_TYPES.MemberExpression && propertyName(init.callee) === "useRef")) return false;
    return !!init.typeArguments && /(?:HTML|SVG|Element|Document)/.test(context.sourceCode.getText(init.typeArguments)) || domReceiver(context, init.arguments[0], seen);
  }
  return false;
}

export const styleBehaviorSelectorRule: Rule<"selector", [Projected<unknown>?]> = {
  meta: { type: "problem", schema: optionSchema, docs: { description: "Keep behavioral DOM selectors independent of CSS Module exports." }, messages: { selector: "Use a ref or stable DOM marker instead of a CSS Module class in a behavioral selector." } },
  create(context) {
    const observation = beginRuleObservation(context, { ruleId: "STYLE-009", executor: { provider: "oxlint", integration: "native", rule: "monoatlas-presentation/behavioral-selectors" } });
    const projected = context.options[0];
    if (projected && !activeScope(context, projected.scope)) return { "Program:exit": () => observation.complete() };
    return { "Program:exit": () => observation.complete(), CallExpression(node) {
      const callee = unwrap(node.callee);
      if (callee?.type !== AST_NODE_TYPES.MemberExpression || !["querySelector", "querySelectorAll", "closest", "matches"].includes(propertyName(callee) ?? "")) return;
      if (!domReceiver(context, callee.object)) {
        if (selectorContainsModule(context, node.arguments[0])) observation.uncertain("A selector receiver could not be proven to be a DOM object.");
        return;
      }
      if (selectorContainsModule(context, node.arguments[0])) context.report({ node, messageId: "selector" });
      else if (node.arguments[0] && staticStrings(context, node.arguments[0]).length === 0) observation.uncertain("A dynamic DOM selector could not be resolved.");
    } };
  },
};

interface SignalPolicy {
  source: { kind: "global"; name: string } | { kind: "import"; module: string; export: string };
  operation: "call" | "read" | "subscribe";
  firstArgument: string[] | null;
  allowed?: Scope[];
}
interface PreferencePolicy {
  keys: { match: { kind: "exact" | "prefix"; value: string }; allowed?: Scope[] }[];
  sinks: ({ source: { kind: "web-storage"; method: string } | { kind: "import"; module: string; export: string }; argument: number; propertyPath: string[] } |
    { source: { kind: "jsx-prop"; module: string; export: string }; prop: string; propertyPath: string[] })[];
}

function importedSource(context: Context, node: Input, source: { module: string; export: string }, prove: (module: string) => boolean, unknown: () => void, seen = new Set<Node>()): boolean {
  node = unwrap(node);
  if (!node || seen.has(node)) return false;
  seen.add(node);
  const imp = imported(context, node);
  if (imp) {
    if (imp.module !== source.module || imp.name !== source.export) return false;
    if (prove(imp.module)) return true;
    unknown();
    return false;
  }
  if (node.type === AST_NODE_TYPES.MemberExpression) {
    const namespace = imported(context, node.object);
    if (namespace?.module !== source.module || namespace.name !== "*" || propertyName(node) !== source.export) return false;
    if (prove(namespace.module)) return true;
    unknown();
    return false;
  }
  return node.type === AST_NODE_TYPES.Identifier && importedSource(context, initializer(context, node), source, prove, unknown, seen);
}

interface StringEvidence { values: string[]; complete: boolean }
type ImportConstants = ReturnType<typeof createUiStaticImports>;
function staticStringEvidence(context: Context, node: Input, imports?: ImportConstants, seen = new Set<Node>()): StringEvidence {
  node = unwrap(node);
  if (!node || seen.has(node)) return { values: [], complete: false };
  seen.add(node);
  if (node.type === AST_NODE_TYPES.Literal && typeof node.value === "string") return { values: [node.value], complete: true };
  if (node.type === AST_NODE_TYPES.TemplateLiteral && node.expressions.length === 0) return { values: [node.quasis[0].value.cooked ?? node.quasis[0].value.raw], complete: true };
  if (node.type === AST_NODE_TYPES.Identifier) {
    const source = imported(context, node);
    if (source && imports && source.name !== "*") return imports(source.module, source.name);
    return staticStringEvidence(context, initializer(context, node), imports, seen);
  }
  if (node.type === AST_NODE_TYPES.MemberExpression && imports) {
    const source = imported(context, node.object);
    const name = propertyName(node);
    if (source?.name === "*" && name !== null) return imports(source.module, name);
  }
  if (node.type === AST_NODE_TYPES.LogicalExpression || node.type === AST_NODE_TYPES.ConditionalExpression) {
    const branches = node.type === AST_NODE_TYPES.LogicalExpression ? [node.left, node.right] : [node.consequent, node.alternate];
    const results = branches.map(item => staticStringEvidence(context, item, imports, new Set(seen)));
    return { values: results.flatMap(result => result.values), complete: results.every(result => result.complete) };
  }
  return { values: [], complete: false };
}
function staticStrings(context: Context, node: Input): string[] {
  return staticStringEvidence(context, node).values;
}

export const presentationSignalRule: Rule<"signal", [({ signals: SignalPolicy[] } | Projected<{ signals: SignalPolicy[] }>)?]> = {
  meta: { type: "problem", schema: optionSchema, docs: { description: "Keep configured presentation signals within their authorized locations." }, messages: { signal: "Read this presentation signal in its authorized host location and pass the resolved presentation to consumers." } },
  create(context) {
    const observation = beginRuleObservation(context, { ruleId: "BOUNDARY-074", executor: { provider: "oxlint", integration: "native", rule: "monoatlas-presentation/raw-signals" } });
    const options = context.options[0];
    const scope = options && "decision" in options ? activeScope(context, options.scope) : undefined;
    const signals = options && "decision" in options ? (scope ? options.decision.signals.filter(signal => !isAllowed(context, scope, signal.allowed ?? [])) : []) : options?.signals ?? [];
    const proveImport = createUiImportResolution(context);
    const unknownImport = () => observation.uncertain("A configured signal import could not be resolved.");
    function matches(node: Input, source: SignalPolicy["source"]) {
      return source.kind === "global" ? globalPath(context, node) === source.name : importedSource(context, node, source, proveImport, unknownImport);
    }
    return {
      "Program:exit": () => observation.complete(),
      CallExpression(node) {
        for (const signal of signals) {
          if (signal.operation === "read" || !matches(node.callee, signal.source)) continue;
          if (signal.firstArgument !== null && !staticStrings(context, node.arguments[0]).some(value => signal.firstArgument?.includes(value))) {
            if (!staticStrings(context, node.arguments[0]).length) observation.uncertain("A configured signal call has a dynamic first argument.");
            continue;
          }
          context.report({ node, messageId: "signal" }); break;
        }
      },
      Identifier(node) {
        if (node.parent?.type === AST_NODE_TYPES.MemberExpression || node.parent?.type === AST_NODE_TYPES.CallExpression && node.parent.callee === node) return;
        if (node.parent?.type === AST_NODE_TYPES.VariableDeclarator && node.parent.id === node) return;
        if (node.parent?.type === AST_NODE_TYPES.Property && node.parent.key === node && !node.parent.computed && !node.parent.shorthand) return;
        if (node.parent?.type === AST_NODE_TYPES.AssignmentExpression && node.parent.left === node && node.parent.operator === "=") return;
        if (signals.some(signal => signal.operation === "read" && signal.source.kind === "global" && signal.source.name === node.name && !variableFor(node, context)?.defs.length)) context.report({ node, messageId: "signal" });
      },
      MemberExpression(node) {
        if (node.parent?.type === AST_NODE_TYPES.AssignmentExpression && node.parent.left === node && node.parent.operator === "=") return;
        if (node.parent?.type === AST_NODE_TYPES.CallExpression && node.parent.callee === node) return;
        if (node.parent?.type === AST_NODE_TYPES.MemberExpression && node.parent.object === node) return;
        if (signals.some(signal => signal.operation === "read" && matches(node, signal.source))) context.report({ node, messageId: "signal" });
      },
    };
  },
};

function propertyValue(context: Context, node: Input, path: string[], seen = new Set<Node>()): Input {
  node = unwrap(node);
  if (!node || seen.has(node)) return null;
  seen.add(node);
  if (!path.length) return node;
  if (node.type === AST_NODE_TYPES.Identifier) return propertyValue(context, initializer(context, node), path, seen);
  if (node.type !== AST_NODE_TYPES.ObjectExpression) return null;
  const property = node.properties.find(item => item.type === AST_NODE_TYPES.Property && bindingName(item) === path[0]);
  return property?.type === AST_NODE_TYPES.Property ? propertyValue(context, property.value, path.slice(1), seen) : null;
}

export const hostPreferenceRule: Rule<"preference", [(PreferencePolicy | Projected<PreferencePolicy>)?]> = {
  meta: { type: "problem", schema: optionSchema, docs: { description: "Keep selection of reserved host preference keys within authorized locations." }, messages: { preference: "Receive the preference key from the host instead of selecting a reserved host key here." } },
  create(context) {
    const observation = beginRuleObservation(context, { ruleId: "BOUNDARY-075", executor: { provider: "oxlint", integration: "native", rule: "monoatlas-presentation/host-preference-keys" } });
    const options = context.options[0];
    const scope = options && "decision" in options ? activeScope(context, options.scope) : undefined;
    const policy = options && "decision" in options ? { ...options.decision, keys: scope ? options.decision.keys.filter(key => !isAllowed(context, scope, key.allowed ?? [])) : [] } : options;
    if (!policy) return { "Program:exit": () => observation.complete() };
    const importedConstants = createUiStaticImports(context);
    const proveImport = createUiImportResolution(context);
    const unknownImport = () => observation.uncertain("A configured preference sink import could not be resolved.");
    function check(node: Node, value: Input, path: string[]) {
      const evidence = staticStringEvidence(context, propertyValue(context, value, path), importedConstants);
      const strings = evidence.values;
      if (!evidence.complete) observation.uncertain("A configured preference sink has a dynamic key.");
      if (strings.some(value => policy!.keys.some(({ match }) => match.kind === "exact" ? value === match.value : value.startsWith(match.value)))) context.report({ node, messageId: "preference" });
    }
    return {
      "Program:exit": () => observation.complete(),
      CallExpression(node) {
        for (const sink of policy.sinks) {
          if (!("argument" in sink)) continue;
          const match = sink.source.kind === "import" ? importedSource(context, node.callee, sink.source, proveImport, unknownImport) : ["localStorage", "sessionStorage"].some(storage => globalPath(context, node.callee) === `${storage}.${sink.source.kind === "web-storage" ? sink.source.method : ""}`);
          if (match) check(node, node.arguments[sink.argument], sink.propertyPath);
        }
      },
      JSXOpeningElement(node) {
        const name = node.name;
        const identifier = name.type === AST_NODE_TYPES.JSXIdentifier ? name : name.type === AST_NODE_TYPES.JSXMemberExpression && name.object.type === AST_NODE_TYPES.JSXIdentifier ? name.object : null;
        if (!identifier) return;
        let scope: TSESLint.Scope.Scope | null = context.sourceCode.getScope(identifier);
        while (scope && !scope.set.has(identifier.name)) scope = scope.upper;
        const variable = scope?.set.get(identifier.name);
        const def = variable?.defs[0];
        const declaration = def?.type === TSESLint.Scope.DefinitionType.ImportBinding && def.parent.type === AST_NODE_TYPES.ImportDeclaration ? def.parent : null;
        const spec = def?.node;
        const exportName = spec?.type === AST_NODE_TYPES.ImportSpecifier && spec.importKind !== "type" ? (spec.imported.type === AST_NODE_TYPES.Identifier ? spec.imported.name : String(spec.imported.value)) : spec?.type === AST_NODE_TYPES.ImportDefaultSpecifier ? "default" : spec?.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? "*" : null;
        for (const sink of policy.sinks) {
          if (!("prop" in sink)) continue;
          const attr = node.attributes.find(item => item.type === AST_NODE_TYPES.JSXAttribute && item.name.type === AST_NODE_TYPES.JSXIdentifier && item.name.name === sink.prop);
          if (attr?.type !== AST_NODE_TYPES.JSXAttribute || !attr.value) continue;
          const directlyImported = declaration && declaration.importKind !== "type" && declaration.source.value === sink.source.module &&
            (name.type === AST_NODE_TYPES.JSXIdentifier && exportName === sink.source.export || name.type === AST_NODE_TYPES.JSXMemberExpression && exportName === "*" && name.property.name === sink.source.export);
          const alias = name.type === AST_NODE_TYPES.JSXIdentifier && def?.type === TSESLint.Scope.DefinitionType.Variable && def.parent.kind === "const" &&
            !variable?.references.some(ref => ref.isWrite() && !ref.init) && importedSource(context, def.node.init, sink.source, proveImport, unknownImport);
          if (directlyImported && !proveImport(sink.source.module)) { unknownImport(); continue; }
          if (!directlyImported && !alias) continue;
          const value = attr.value.type === AST_NODE_TYPES.JSXExpressionContainer ? attr.value.expression : attr.value;
          if (value.type !== AST_NODE_TYPES.JSXEmptyExpression) check(attr, value, sink.propertyPath);
        }
      },
    };
  },
};
