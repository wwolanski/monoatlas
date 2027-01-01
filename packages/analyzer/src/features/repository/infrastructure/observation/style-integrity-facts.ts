import type { StyleIntegrityParser, StylePosition, StyleSourceFacts } from "#src/features/repository/domain/style-integrity-facts.types.js";

import type { DefaultTreeAdapterMap, parse as parseHtml } from "parse5";
import type postcss from "postcss";
import type selectorParser from "postcss-selector-parser";
import type valueParser from "postcss-value-parser";
import type ts from "typescript";

const geometry = /^(?:width|min-width|max-width|height|min-height|max-height|(?:padding|margin)-(?:top|right|bottom|left|block-start|block-end|inline-start|inline-end))$/;
const dataName = (name: string) => `data-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

type StyleDependencies = { css: typeof postcss; selectors: typeof selectorParser; values: typeof valueParser; compiler: typeof ts; markup: typeof parseHtml };
type TargetResolver = NonNullable<Parameters<StyleIntegrityParser>[2]>;

function createRecorder(file: string, values: typeof valueParser, resolveTarget: TargetResolver) {
  const facts: StyleSourceFacts = { file, imports: [], duplicateDeclarations: [], moduleExports: [], moduleReads: [], customProperties: [], domContracts: [], classGroups: [], declarations: [], unknown: [] };
  const unknown = (kind: string, reason: string, point: StylePosition) => facts.unknown.push({ kind, reason, ...point });
  const property = (name: string, operation: "read" | "write", fallback: boolean, point: StylePosition, supply = operation === "write") => {
    facts.customProperties.push({ name, operation, fallback, supply, ...point });
    facts.domContracts.push({ kind: "custom-property", name, operation, ...point });
  };
  const variables = (value: string, point: StylePosition) => {
    values(value).walk((node) => {
      if (node.type !== "function" || node.value.toLowerCase() !== "var") return;
      const parts = node.nodes.filter((part) => part.type !== "space" && part.type !== "comment");
      const first = parts[0];
      if (first?.type === "word" && /^--[\w-]+$/.test(first.value)) property(first.value, "read", parts.some((part) => part.type === "div" && part.value === ","), point);
      else unknown("custom-property", "Unrecognized var() name", point);
    });
  };
  return { facts, unknown, property, variables, resolveTarget };
}
type Recorder = ReturnType<typeof createRecorder>;

function recognizeMarkup(markup: typeof parseHtml, contents: string, context: Recorder): StyleSourceFacts {
  const { facts, unknown, resolveTarget } = context;
  const document = markup(contents, { sourceCodeLocationInfo: true });
  const visit = (node: DefaultTreeAdapterMap["node"]) => {
    if (!("childNodes" in node)) return;
    if ("tagName" in node && node.tagName.toLowerCase() === "link") {
      const attrs = new Map(node.attrs.map(({ name, value }) => [name.toLowerCase(), value]));
      if ((attrs.get("rel") ?? "").toLowerCase().split(/\s+/).includes("stylesheet")) {
        const point = { line: node.sourceCodeLocation?.startTag?.startLine ?? 1, column: node.sourceCodeLocation?.startTag?.startCol ?? 1 };
        const specifier = attrs.get("href");
        if (specifier) { const target = resolveTarget(specifier); facts.imports.push({ kind: "html-link", specifier, target, ...point }); if (!target) unknown("stylesheet-import", `Unresolved stylesheet import ${specifier}`, point); }
        else unknown("stylesheet-import", "Stylesheet link has no href", point);
      }
    }
    if ("tagName" in node && node.tagName.toLowerCase() === "style") unknown("stylesheet-profile", "Inline stylesheet is not inspected", { line: node.sourceCodeLocation?.startTag?.startLine ?? 1, column: node.sourceCodeLocation?.startTag?.startCol ?? 1 });
    node.childNodes.forEach(visit);
    if ("content" in node && node.content) visit(node.content);
  };
  visit(document); return facts;
}

function recognizeStylesheet({ css, selectors, values }: StyleDependencies, contents: string, file: string, context: Recorder): StyleSourceFacts {
  const { facts, unknown, property, variables, resolveTarget } = context;
  if (!/\.css$/i.test(file)) { unknown("stylesheet-profile", "Preprocessor output and exports are not recognized", { line: 1, column: 1 }); return facts; }
  const root = css.parse(contents, { from: file });
  const pos = (node: postcss.Node) => ({ line: node.source?.start?.line ?? 1, column: node.source?.start?.column ?? 1 });
  const declarationKeys = new Map<string, StylePosition>();
  root.walkRules((rule) => {
    const point = pos(rule);
    const parsed = selectors().astSync(rule.selector);
    rule.each((node) => {
      if (node.type !== "decl") return;
      const context: string[] = []; let parent = rule.parent;
      while (parent && parent.type !== "root") { if (parent.type === "atrule") context.unshift(`@${parent.name} ${parent.params}`); else if (parent.type === "rule") context.unshift(parent.selector); parent = parent.parent; }
      const key = JSON.stringify([context, rule.selector, node.prop, node.value, node.important]);
      const first = declarationKeys.get(key);
      if (first) facts.duplicateDeclarations.push({ selector: rule.selector, property: node.prop, value: node.value, firstLine: first.line, firstColumn: first.column, ...pos(node) });
      else declarationKeys.set(key, pos(node));
    });
    parsed.walkAttributes((attribute) => { if (attribute.attribute.startsWith("data-")) facts.domContracts.push({ kind: "attribute", name: attribute.attribute, operation: "read", ...point }); });
    if (/\.module\.css$/i.test(file)) {
      if (/:global\b/.test(rule.selector)) unknown("module-exports", "Global selector mode may change module exports", point);
      parsed.walkClasses((node) => {
        let parent = node.parent; let global = false;
        while (parent) { if (parent.type === "pseudo" && parent.value === ":global") global = true; parent = parent.parent; }
        if (!global && !facts.moduleExports.some((entry) => entry.name === node.value)) facts.moduleExports.push({ name: node.value, ...point });
      });
      if (rule.selector.trim() === ":export") rule.walkDecls((decl) => { facts.moduleExports.push({ name: decl.prop, ...pos(decl) }); });
    }
    if (parsed.nodes.length !== 1 || parsed.nodes[0].nodes.length !== 1 || parsed.nodes[0].nodes[0].type !== "class" || rule.parent?.type === "rule") return;
    const className = parsed.nodes[0].nodes[0].value;
    const conditions: string[] = []; let layer: string | null = null; let valid = true;
    let parent: postcss.Node | undefined = rule.parent;
    while (parent && parent.type !== "root") {
      if (parent.type !== "atrule") { valid = false; break; }
      const atRule = parent as postcss.AtRule;
      if (atRule.name === "layer" && atRule.params.trim() && layer === null) layer = atRule.params.trim();
      else if (["media", "supports", "container"].includes(atRule.name)) conditions.unshift(`@${atRule.name} ${atRule.params.trim()}`);
      else { valid = false; break; }
      parent = parent.parent;
    }
    if (!valid) return;
    rule.each((node) => { if (node.type === "decl" && geometry.test(node.prop)) facts.declarations.push({ className, property: node.prop, value: node.value, important: Boolean(node.important), layer, conditions, ...pos(node) }); });
  });
  root.walkAtRules((rule) => {
    const point = pos(rule);
    if (rule.name === "property" && /^--[\w-]+$/.test(rule.params.trim())) {
      const descriptors = new Map<string, string>();
      rule.each((node) => { if (node.type === "decl") descriptors.set(node.prop, node.value.trim()); });
      const syntax = descriptors.get("syntax"); const inherits = descriptors.get("inherits"); const initial = descriptors.get("initial-value");
      if ((syntax === "'*'" || syntax === '"*"') && (inherits === "true" || inherits === "false") ||
          (syntax === "'<length>'" || syntax === '"<length>"') && /^(?:0|[+-]?(?:\d+\.?\d*|\.\d+)(?:px))$/i.test(initial ?? "") && (inherits === "true" || inherits === "false") ||
          (syntax === "'<color>'" || syntax === '"<color>"') && /^(?:#[\da-f]{3}|#[\da-f]{4}|#[\da-f]{6}|#[\da-f]{8}|black|white|red|green|blue|transparent)$/i.test(initial ?? "") && (inherits === "true" || inherits === "false")) property(rule.params.trim(), "write", false, point);
      else unknown("custom-property", "Unrecognized or invalid @property registration", point);
    }
    if (rule.name === "import") {
      const parts = values(rule.params).nodes.filter((node) => node.type !== "space" && node.type !== "comment");
      const first = parts[0];
      const specifier = first?.type === "string" ? first.value : first?.type === "function" && first.value.toLowerCase() === "url" && first.nodes.length === 1 && (first.nodes[0].type === "word" || first.nodes[0].type === "string") ? first.nodes[0].value : null;
      if (specifier) { const target = resolveTarget(specifier); facts.imports.push({ kind: "css-import", specifier, target, ...point }); if (!target) unknown("stylesheet-import", `Unresolved stylesheet import ${specifier}`, point); }
      else unknown("stylesheet-import", `Unrecognized stylesheet import ${rule.params}`, point);
    }
    if (rule.name === "container") { const match = /^([\w-]+)\s+(?:\(|style\()/i.exec(rule.params.trim()); if (match) facts.domContracts.push({ kind: "container", name: match[1], operation: "read", ...point }); }
  });
  root.walkDecls((decl) => {
    const point = pos(decl);
    if (decl.prop.startsWith("--")) property(decl.prop, "write", false, point);
    variables(decl.value, point);
    if (decl.prop === "container-name" || decl.prop === "container") {
      const names = decl.value.split("/")[0].trim().split(/\s+/);
      for (const name of names) {
        if (/^[a-z_][\w-]*$/i.test(name) && !["none", "normal"].includes(name)) facts.domContracts.push({ kind: "container", name, operation: "write", ...point });
        else if (!["none", "normal"].includes(name)) unknown("container", "Dynamic or unrecognized container name", point);
      }
    }
    if (decl.prop === "composes") {
      const match = /^\s*([\w\s-]+)\s+from\s+["']([^"']+)["']/.exec(decl.value);
      if (match) {
        const target = resolveTarget(match[2]);
        facts.imports.push({ kind: "css-composes", specifier: match[2], target, ...point });
        for (const key of match[1].trim().split(/\s+/)) facts.moduleReads.push({ binding: "composes", key, specifier: match[2], target, ...point });
        if (!target) unknown("module-resolution", `Unresolved CSS composition ${match[2]}`, point);
      } else if (/\bfrom\b/.test(decl.value) && !/\bfrom\s+global\s*$/.test(decl.value)) unknown("module-read", "Unrecognized composition", point);
      else if (!/\bfrom\b/.test(decl.value) && /^(?:[\w-]+\s*)+$/.test(decl.value)) {
        for (const key of decl.value.trim().split(/\s+/)) facts.moduleReads.push({ binding: "composes", key, specifier: "", target: file, ...point });
      }
    }
  });
  return facts;
}

function recognizeScript(compiler: typeof ts, contents: string, file: string, context: Recorder): StyleSourceFacts {
  const { facts, unknown, property, variables, resolveTarget } = context;
  const source = compiler.createSourceFile(file, contents, compiler.ScriptTarget.Latest, true, /\.[jt]sx$/i.test(file) ? compiler.ScriptKind.TSX : compiler.ScriptKind.TS);
  const diagnostic = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.[0];
  if (diagnostic) throw new SyntaxError(`${file}: ${compiler.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);
  const pos = (node: ts.Node) => { const p = source.getLineAndCharacterOfPosition(node.getStart(source)); return { line: p.line + 1, column: p.character + 1 }; };
  const bindings = new Map<string, { specifier: string; target: string | null }>();
  for (const statement of source.statements) if (compiler.isImportDeclaration(statement) && compiler.isStringLiteral(statement.moduleSpecifier) && /\.module\.css(?:[?#].*)?$/i.test(statement.moduleSpecifier.text) && statement.importClause?.name) {
    const specifier = statement.moduleSpecifier.text; const target = resolveTarget(specifier);
    bindings.set(statement.importClause.name.text, { specifier, target });
    if (!target) unknown("module-resolution", `Unresolved CSS module ${specifier}`, pos(statement));
  }
  const aliasDeclarations = new Set<ts.Node>();
  for (const statement of source.statements) {
    if (!compiler.isVariableStatement(statement) || !(statement.declarationList.flags & compiler.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!compiler.isIdentifier(declaration.name) || !declaration.initializer || !compiler.isIdentifier(declaration.initializer)) continue;
      const binding = bindings.get(declaration.initializer.text);
      if (binding && !bindings.has(declaration.name.text)) { bindings.set(declaration.name.text, binding); aliasDeclarations.add(declaration); }
    }
  }
  const styleBindings = new Set<string>();
  const elementBindings = new Set<string>();
  let documentShadowed = false;
  let requireShadowed = false;
  const shadowed = new Set<string>();
  const scanBindings = (node: ts.Node) => {
    if ((compiler.isParameter(node) || compiler.isVariableDeclaration(node) || compiler.isFunctionDeclaration(node) || compiler.isClassDeclaration(node)) && node.name && compiler.isIdentifier(node.name) && node.name.text === "require") requireShadowed = true;
    if ((compiler.isImportClause(node) && node.name?.text === "require") || (compiler.isImportSpecifier(node) || compiler.isNamespaceImport(node) || compiler.isImportEqualsDeclaration(node)) && node.name.text === "require") requireShadowed = true;
    if ((compiler.isParameter(node) || compiler.isVariableDeclaration(node)) && compiler.isIdentifier(node.name) && node.type && compiler.isTypeReferenceNode(node.type) && compiler.isIdentifier(node.type.typeName)) {
      if (node.type.typeName.text === "CSSStyleDeclaration") styleBindings.add(node.name.text);
      if (/^(?:Element|HTMLElement|SVGElement|HTML[A-Za-z]+Element)$/.test(node.type.typeName.text)) elementBindings.add(node.name.text);
    }
    if ((compiler.isParameter(node) || compiler.isVariableDeclaration(node) || compiler.isFunctionDeclaration(node) || compiler.isClassDeclaration(node)) && node.name && compiler.isIdentifier(node.name) && node.name.text === "document") documentShadowed = true;
    if ((compiler.isParameter(node) || compiler.isVariableDeclaration(node) || compiler.isFunctionDeclaration(node) || compiler.isClassDeclaration(node)) && node.name && compiler.isIdentifier(node.name) && bindings.has(node.name.text) && !aliasDeclarations.has(node)) shadowed.add(node.name.text);
    compiler.forEachChild(node, scanBindings);
  };
  scanBindings(source);
  for (const name of shadowed) unknown("module-read", `CSS module binding ${name} is shadowed or reassigned`, { line: 1, column: 1 });
  const literal = (node: ts.Node | undefined): string | null => node && (compiler.isStringLiteralLike(node) || compiler.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
  const isDocument = (node: ts.Node): boolean => !documentShadowed && compiler.isIdentifier(node) && node.text === "document";
  const isElement = (node: ts.Node): boolean => {
    if (compiler.isIdentifier(node)) return elementBindings.has(node.text);
    if (compiler.isPropertyAccessExpression(node) && isDocument(node.expression)) return ["body", "documentElement"].includes(node.name.text);
    if (compiler.isCallExpression(node) && compiler.isPropertyAccessExpression(node.expression) && isDocument(node.expression.expression)) return ["querySelector", "getElementById", "createElement"].includes(node.expression.name.text);
    return false;
  };
  const classRead = (node: ts.Node): { binding: string; key: string | null; specifier: string; target: string | null } | null => {
    if (!compiler.isPropertyAccessExpression(node) && !compiler.isElementAccessExpression(node)) return null;
    if (!compiler.isIdentifier(node.expression)) return null;
    const binding = bindings.get(node.expression.text); if (!binding || shadowed.has(node.expression.text)) return null;
    return { binding: node.expression.text, key: compiler.isPropertyAccessExpression(node) ? node.name.text : literal(node.argumentExpression), ...binding };
  };
  const visitImports = (node: ts.Node, point: StylePosition) => {
    const recordImport = (specifier: string, kind: string) => {
      if (!/\.(?:css|scss|sass|less|styl)(?:[?#].*)?$/i.test(specifier)) return;
      const target = resolveTarget(specifier); facts.imports.push({ kind, specifier, target, ...point });
      if (!target) unknown("stylesheet-import", `Unresolved stylesheet import ${specifier}`, point);
    };
    if (compiler.isImportDeclaration(node) && compiler.isStringLiteral(node.moduleSpecifier) && !node.importClause?.isTypeOnly && !(node.importClause?.namedBindings && compiler.isNamedImports(node.importClause.namedBindings) && !node.importClause.name && node.importClause.namedBindings.elements.length > 0 && node.importClause.namedBindings.elements.every((item) => item.isTypeOnly))) recordImport(node.moduleSpecifier.text, "static-import");
    else if (compiler.isExportDeclaration(node) && node.moduleSpecifier && compiler.isStringLiteral(node.moduleSpecifier) && !node.isTypeOnly && !(node.exportClause && compiler.isNamedExports(node.exportClause) && node.exportClause.elements.length > 0 && node.exportClause.elements.every((item) => item.isTypeOnly))) recordImport(node.moduleSpecifier.text, "reexport");
    else if (compiler.isCallExpression(node) && node.expression.kind === compiler.SyntaxKind.ImportKeyword) {
      const specifier = literal(node.arguments[0]); if (specifier !== null) recordImport(specifier, "dynamic-import"); else unknown("stylesheet-import", "Dynamic import target is unknown", point);
    } else if (compiler.isCallExpression(node) && compiler.isIdentifier(node.expression) && node.expression.text === "require") {
      const specifier = literal(node.arguments[0]);
      if (requireShadowed) unknown("stylesheet-import", "CommonJS require binding is shadowed", point);
      else if (specifier !== null) recordImport(specifier, "require");
      else unknown("stylesheet-import", "Dynamic CommonJS require target is unknown", point);
    }
  };
  const visitModuleReads = (node: ts.Node, point: StylePosition) => {
    const read = classRead(node);
    if (compiler.isVariableDeclaration(node) && compiler.isObjectBindingPattern(node.name) && node.initializer && compiler.isIdentifier(node.initializer)) {
      const binding = bindings.get(node.initializer.text);
      if (binding) for (const element of node.name.elements) {
        const key = element.propertyName ? (compiler.isIdentifier(element.propertyName) || compiler.isStringLiteral(element.propertyName) ? element.propertyName.text : null) : compiler.isIdentifier(element.name) ? element.name.text : null;
        facts.moduleReads.push({ binding: node.initializer.text, key, ...binding, ...pos(element) });
        if (key === null || element.dotDotDotToken) unknown("module-read", "Dynamic or rest CSS module destructuring", pos(element));
      }
    }
    if (read) { facts.moduleReads.push({ ...read, ...point }); if (read.key === null) unknown("module-read", "Dynamic CSS module key", point); }
    if (compiler.isIdentifier(node) && bindings.has(node.text) && !shadowed.has(node.text)) {
      const parent = node.parent;
      const member = (compiler.isPropertyAccessExpression(parent) || compiler.isElementAccessExpression(parent)) && parent.expression === node;
      const importBinding = compiler.isImportClause(parent) && parent.name === node;
      const alias = compiler.isVariableDeclaration(parent) && parent.initializer === node && (aliasDeclarations.has(parent) || compiler.isObjectBindingPattern(parent.name));
      if (!member && !importBinding && !alias && !(compiler.isVariableDeclaration(parent) && parent.name === node && aliasDeclarations.has(parent))) {
        const binding = bindings.get(node.text)!;
        facts.moduleReads.push({ binding: node.text, key: null, ...binding, ...point });
        unknown("module-read", "CSS module binding escapes static analysis or is reassigned", point);
      }
    }
  };
  const visitJsx = (node: ts.Node, point: StylePosition) => {
    if (compiler.isJsxAttribute(node)) {
      const name = node.name.getText(source);
      if (name.startsWith("data-")) {
        const tag = node.parent.parent.tagName;
        if (compiler.isIdentifier(tag) && /^[a-z]/.test(tag.text)) facts.domContracts.push({ kind: "attribute", name, operation: "write", ...point });
        else unknown("attribute", "Custom component attribute forwarding is not recognized", point);
      }
      if (name === "className" && node.initializer && compiler.isJsxExpression(node.initializer) && node.initializer.expression && compiler.isJsxAttributes(node.parent)) {
        const tag = node.parent.parent.tagName;
        if (compiler.isIdentifier(tag) && /^[a-z]/.test(tag.text)) {
          const classes: StyleSourceFacts["classGroups"][number]["classes"] = [];
          const collect = (child: ts.Expression): boolean => {
            const found = classRead(child);
            if (found?.key && found.target) { classes.push({ key: found.key, specifier: found.specifier, target: found.target }); return true; }
            if (compiler.isStringLiteralLike(child) || compiler.isNoSubstitutionTemplateLiteral(child)) return true;
            if (compiler.isParenthesizedExpression(child)) return collect(child.expression);
            if (compiler.isTemplateExpression(child)) {
              let previous = child.head.text;
              for (const [index, span] of child.templateSpans.entries()) {
                if (previous && !/\s$/.test(previous) || span.literal.text && !/^\s/.test(span.literal.text) || index < child.templateSpans.length - 1 && !/\s$/.test(span.literal.text)) return false;
                if (!collect(span.expression)) return false;
                previous = span.literal.text;
              }
              return true;
            }
            return false;
          };
          const complete = collect(node.initializer.expression);
          if (complete && classes.length > 1) facts.classGroups.push({ classes, ...point });
          else if (!complete) unknown("class-group", "Dynamic or unresolved class composition", point);
        }
      }
      if (name === "style" && node.initializer && compiler.isJsxExpression(node.initializer) && node.initializer.expression) {
        if (compiler.isObjectLiteralExpression(node.initializer.expression)) {
          for (const entry of node.initializer.expression.properties) {
            if (!compiler.isPropertyAssignment(entry)) { unknown("custom-property", "Dynamic inline style property", pos(entry)); continue; }
            const key = compiler.isIdentifier(entry.name) || compiler.isStringLiteral(entry.name) ? entry.name.text : null;
            if (key?.startsWith("--")) property(key, "write", false, pos(entry));
            if (key === null) unknown("custom-property", "Dynamic inline style key", pos(entry));
            const value = literal(entry.initializer); if (value !== null) variables(value, pos(entry));
          }
        } else unknown("custom-property", "Dynamic inline style object", point);
      }
    }
  };
  const visitDomAccess = (node: ts.Node, point: StylePosition) => {
    if (compiler.isCallExpression(node) && compiler.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text; const name = literal(node.arguments[0]);
      if (["getAttribute", "hasAttribute", "setAttribute", "removeAttribute"].includes(method)) {
        if (!isElement(node.expression.expression)) unknown("attribute", "Attribute receiver is not a recognized DOM element", point);
        else if (name?.startsWith("data-")) facts.domContracts.push({ kind: "attribute", name, operation: method.startsWith("get") || method.startsWith("has") ? "read" : "write", ...point });
        else if (name === null) unknown("attribute", "Dynamic attribute name", point);
      }
      const receiver = node.expression.expression;
      const styleReceiver = compiler.isIdentifier(receiver) && styleBindings.has(receiver.text) || compiler.isPropertyAccessExpression(receiver) && receiver.name.text === "style" && isElement(receiver.expression) || compiler.isCallExpression(receiver) && compiler.isIdentifier(receiver.expression) && receiver.expression.text === "getComputedStyle";
      if (["getPropertyValue", "setProperty", "removeProperty"].includes(method) && styleReceiver) {
        if (name?.startsWith("--") && method === "getPropertyValue") facts.domContracts.push({ kind: "custom-property", name, operation: "read", ...point });
        else if (name?.startsWith("--")) property(name, "write", false, point, method === "setProperty");
        else if (name === null) unknown("custom-property", "Dynamic custom property name", point);
      }
    }
    if ((compiler.isPropertyAccessExpression(node) || compiler.isElementAccessExpression(node)) && compiler.isPropertyAccessExpression(node.expression) && node.expression.name.text === "dataset") {
      const name = compiler.isPropertyAccessExpression(node) ? node.name.text : literal(node.argumentExpression);
      if (!isElement(node.expression.expression)) unknown("attribute", "Dataset receiver is not a recognized DOM element", point);
      else if (name !== null) {
        const parent = node.parent; const write = compiler.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind >= compiler.SyntaxKind.FirstAssignment && parent.operatorToken.kind <= compiler.SyntaxKind.LastAssignment || compiler.isDeleteExpression(parent);
        facts.domContracts.push({ kind: "attribute", name: dataName(name), operation: write ? "write" : "read", ...point });
      } else unknown("attribute", "Dynamic dataset key", point);
    }
  };
  const visit = (node: ts.Node) => {
    const point = pos(node);
    visitImports(node, point);
    visitModuleReads(node, point);
    visitJsx(node, point);
    visitDomAccess(node, point);
    compiler.forEachChild(node, visit);
  };
  visit(source);
  return facts;
}

/** Parse bounded source facts without loading consumer configuration or code. */
export function recognizeStyleIntegrityFactsWith(dependencies: StyleDependencies, contents: Parameters<StyleIntegrityParser>[0], file: Parameters<StyleIntegrityParser>[1], resolveTarget: TargetResolver = () => null): StyleSourceFacts {
  const context = createRecorder(file, dependencies.values, resolveTarget);
  if (/\.html$/i.test(file)) return recognizeMarkup(dependencies.markup, contents, context);
  if (/\.(?:css|scss|sass|less|styl)$/i.test(file)) return recognizeStylesheet(dependencies, contents, file, context);
  return recognizeScript(dependencies.compiler, contents, file, context);
}
