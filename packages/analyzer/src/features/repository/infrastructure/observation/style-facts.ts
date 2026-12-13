import { type DefaultTreeAdapterMap } from "parse5";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";
import valueParser from "postcss-value-parser";
import ts from "typescript";

import type { parse as parseHtml } from "parse5";

interface Position { line: number; column: number }
interface StyleImport extends Position { kind: string; specifier: string }
interface StyleEffect extends Position { kind: string; name?: string }
interface StyleSelector extends Position { selector: string; localAnchor: boolean; globalEscape: boolean }

const stylesheetSpecifier = (value: string) => /(?:\.css|\.scss|\.sass|\.less|\.styl)(?:[?#].*)?$/i.test(value);

function location(node: ts.Node, source: ts.SourceFile) {
  const point = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { line: point.line + 1, column: point.character + 1 };
}

function styleStart(node: postcss.Node) {
  const start = node.source?.start;
  if (!start) throw new SyntaxError("Missing source location for CSS node.");
  return start;
}

function importValue(value: string) {
  const nodes = valueParser(value).nodes.filter((node) => node.type !== "space" && node.type !== "comment");
  const first = nodes[0];
  if (!first) return null;
  if (first.type === "string") return decodeCssEscapes(first.value);
  if (first.type === "function" && first.value.toLowerCase() === "url") {
    const parts = first.nodes.filter((node) => node.type !== "space" && node.type !== "comment");
    if (parts.length === 1 && (parts[0].type === "string" || parts[0].type === "word")) {
      return decodeCssEscapes(parts[0].value);
    }
  }
  return null;
}

function decodeCssEscapes(value: string) {
  return value.replace(/\\(?:([\da-f]{1,6})\s?|\r\n|[\n\r\f]|(.)?)/gi, (_match, hex: string | undefined, escaped: string | undefined) => {
    if (hex) {
      const codePoint = Number.parseInt(hex, 16);
      return codePoint === 0 || codePoint > 0x10ffff ? "\uFFFD" : String.fromCodePoint(codePoint);
    }
    return escaped ?? "";
  });
}

function composesSpecifier(value: string) {
  const nodes = valueParser(value).nodes.filter((node) => node.type !== "space" && node.type !== "comment");
  const fromIndex = nodes.findIndex((node) => node.type === "word" && node.value.toLowerCase() === "from");
  if (fromIndex < 0 || !nodes[fromIndex + 1]) return { specifier: null, hasFrom: false };
  const source = nodes[fromIndex + 1];
  if (source.type === "word" && source.value.toLowerCase() === "global") return { specifier: null, hasFrom: true, global: true };
  if (source.type === "string") return { specifier: decodeCssEscapes(source.value), hasFrom: true };
  return { specifier: null, hasFrom: true };
}

function branchHasLocalAnchor(branch: selectorParser.Selector): boolean {
  let anchored = false;
  branch.each((node) => {
    if (node.type === "class" || node.type === "id") anchored = true;
    if (node.type === "pseudo" && [":is", ":where", ":local"].includes(node.value.toLowerCase()) && node.nodes?.length) {
      anchored ||= node.nodes.every((nested) => branchHasLocalAnchor(nested));
    }
  });
  return anchored;
}

function selectorFacts(selector: string, parentAnchored: boolean, rule: postcss.Rule, source: string, output: StyleSelector[]) {
  const parsed = selectorParser().astSync(selector);
  parsed.walkPseudos((node) => {
    if (node.value.includes("\\")) {
      const point = rule.source?.start ?? { line: 1, column: 1 };
      throw new SyntaxError(`${source}:${point.line}:${point.column}: escaped pseudo-selector names are not supported by style analysis`);
    }
  });
  parsed.each((branch) => {
    const localAnchor = parentAnchored || branchHasLocalAnchor(branch);
    let globalEscape = false;
    branch.walk((node) => {
      if (node.type === "pseudo" && node.value.toLowerCase() === ":global") globalEscape = true;
    });
    const point = rule.source?.start ?? { line: 1, column: 1 };
    output.push({ selector: branch.toString().trim(), line: point.line, column: point.column, localAnchor, globalEscape });
  });
}

function rawAtRuleName(contents: string, node: postcss.AtRule) {
  let index = styleStart(node).offset + 1;
  const start = index;
  while (index < contents.length) {
    const character = contents[index];
    if (character === "\\") {
      index += 1;
      if (/[\da-f]/i.test(contents[index] ?? "")) {
        let digits = 0;
        while (digits < 6 && /[\da-f]/i.test(contents[index] ?? "")) { index += 1; digits += 1; }
        if (/[\t\n\f\r ]/.test(contents[index] ?? "")) index += 1;
      } else if (index < contents.length) index += 1;
      continue;
    }
    if (/[\t\n\f\r ]/.test(character) || ";{}".includes(character) || character === "/" && contents[index + 1] === "*") break;
    index += 1;
  }
  return contents.slice(start, index);
}

function rejectEscapedAtRuleName(contents: string, node: postcss.AtRule, filename: string) {
  if (rawAtRuleName(contents, node).includes("\\")) {
    throw new SyntaxError(`${filename}:${styleStart(node).line}:${styleStart(node).column}: escaped at-rule names are not supported by style analysis`);
  }
}

function importLayerEffect(params: string, node: postcss.AtRule, effects: StyleEffect[]) {
  const values = valueParser(params).nodes.filter((part) => part.type !== "space" && part.type !== "comment");
  const layer = values.slice(1).find((part) => (part.type === "function" && part.value.toLowerCase() === "layer") ||
    (part.type === "word" && part.value.toLowerCase() === "layer"));
  if (!layer) return;
  effects.push({ kind: "layer-order", name: layer.type === "function" ? valueParser.stringify(layer.nodes).trim() : "",
    line: styleStart(node).line, column: styleStart(node).column });
}

/** Parse CSS into syntax facts. Policy decisions belong to the domain evaluator. */
export function parseStyleFactsWith(parseSelector: typeof selectorParser, contents: string, filename = "style.css"): { imports: StyleImport[]; selectors: StyleSelector[]; globalEffects: StyleEffect[]; } {
  const root = postcss.parse(contents, { from: filename });
  const imports: StyleImport[] = [];
  const selectors: StyleSelector[] = [];
  const globalEffects: StyleEffect[] = [];

  function visit(container: postcss.Root | postcss.AtRule | postcss.Rule, inheritedAnchor = false, inKeyframes = false) {
    container.each?.((node) => {
      if (node.type === "atrule") {
        rejectEscapedAtRuleName(contents, node, filename);
        const name = node.name.toLowerCase();
        if (name === "import") {
          const specifier = importValue(node.params);
          if (specifier === null) throw new SyntaxError(`${filename}:${styleStart(node).line}:${styleStart(node).column}: could not recognize CSS @import address`);
          imports.push({ specifier, kind: "css-import", line: styleStart(node).line, column: styleStart(node).column });
          importLayerEffect(node.params, node, globalEffects);
        }
        if (["font-face", "property", "counter-style", "page", "font-feature-values", "font-palette-values", "view-transition"].includes(name)) {
          globalEffects.push({ kind: name, line: styleStart(node).line, column: styleStart(node).column });
        }
        // Layer names and their declaration order participate in the document-wide cascade.
        if (name === "layer") globalEffects.push({ kind: "layer-order", name: node.params.trim(), line: styleStart(node).line, column: styleStart(node).column });
        const keyframes = name === "keyframes" || name.endsWith("-keyframes");
        if (keyframes && /:global\s*\(/i.test(node.params)) globalEffects.push({ kind: "keyframes", line: styleStart(node).line, column: styleStart(node).column });
        if (node.nodes) visit(node, inheritedAnchor, inKeyframes || keyframes);
        return;
      }
      if (node.type === "decl") {
        if (node.prop.toLowerCase() === "composes") {
          const parsed = composesSpecifier(node.value);
          if (parsed.hasFrom && !parsed.global) {
            if (parsed.specifier === null) throw new SyntaxError(`${filename}:${styleStart(node).line}:${styleStart(node).column}: could not recognize CSS composes source`);
            imports.push({ specifier: parsed.specifier, kind: "css-composes", line: styleStart(node).line, column: styleStart(node).column });
          }
        }
        return;
      }
      if (node.type !== "rule") return;
      const isKeyframeStep = inKeyframes && /^(?:from|to|(?:\d+(?:\.\d+)?%)(?:\s*,\s*(?:\d+(?:\.\d+)?%))*)$/i.test(node.selector.trim());
      if (!isKeyframeStep) {
        selectorFacts(node.selector, inheritedAnchor, node, contents, selectors);
      }
      const parsed = parseSelector().astSync(node.selector);
      const hasLocalClass = parsed.nodes.length > 0 && parsed.nodes.every((branch) => branchHasLocalAnchor(branch));
      visit(node, inheritedAnchor || hasLocalClass, inKeyframes);
    });
  }

  visit(root);
  return { imports, selectors, globalEffects };
}

function sourceText(node: ts.Node) {
  return ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null;
}

/** Recognize JavaScript/TypeScript references to stylesheets without resolving paths. */
export function parseStyleScriptImportsWith(compiler: typeof ts, contents: string, filename = "source.ts"): { imports: StyleImport[]; unrecognized: StyleEffect[]; } {
  const source = compiler.createSourceFile(filename, contents, compiler.ScriptTarget.Latest, true, filename.endsWith("x") ? compiler.ScriptKind.TSX : compiler.ScriptKind.TS);
  const diagnostic = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.[0];
  if (diagnostic) {
    const point = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    throw new SyntaxError(`${filename}:${point.line + 1}:${point.character + 1}: ${compiler.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);
  }
  const imports: StyleImport[] = [];
  const unrecognized: StyleEffect[] = [];
  let hasRequireBinding = false;
  const bindingHasRequireName = (name: ts.BindingName): boolean => compiler.isIdentifier(name) ? name.text === "require"
    : compiler.isObjectBindingPattern(name) || compiler.isArrayBindingPattern(name)
      ? name.elements.some((element) => !compiler.isOmittedExpression(element) && bindingHasRequireName(element.name))
      : false;
  function findRequireBinding(node: ts.Node) {
    if (compiler.isParameter(node) && bindingHasRequireName(node.name) ||
        compiler.isVariableDeclaration(node) && bindingHasRequireName(node.name) ||
        (compiler.isFunctionDeclaration(node) || compiler.isFunctionExpression(node) || compiler.isClassDeclaration(node) || compiler.isClassExpression(node)) && node.name?.text === "require" ||
        compiler.isImportEqualsDeclaration(node) && node.name.text === "require" ||
        compiler.isImportClause(node) && node.name?.text === "require" ||
        compiler.isImportSpecifier(node) && node.name.text === "require" ||
        compiler.isNamespaceImport(node) && node.name.text === "require") hasRequireBinding = true;
    compiler.forEachChild(node, findRequireBinding);
  }
  findRequireBinding(source);
  const record = (specifierNode: ts.Node | undefined, kind: string, owner: ts.Node) => {
    if (!specifierNode) return;
    const specifier = specifierNode && sourceText(specifierNode);
    if (specifier !== null && specifier !== undefined) {
      if (stylesheetSpecifier(specifier)) imports.push({ specifier, kind, ...location(owner, source) });
      return;
    }
    if (owner) unrecognized.push({ kind, ...location(owner, source) });
  };
  function visit(node: ts.Node) {
    if (compiler.isImportDeclaration(node) && !isTypeOnlyImport(node)) {
      record(node.moduleSpecifier, "static-import", node);
    } else if (compiler.isExportDeclaration(node) && !isTypeOnlyExport(node)) {
      record(node.moduleSpecifier, "reexport", node);
    } else if (compiler.isCallExpression(node)) {
      const dynamic = node.expression.kind === compiler.SyntaxKind.ImportKeyword;
      const require = compiler.isIdentifier(node.expression) && node.expression.text === "require";
      if (dynamic) record(node.arguments[0], "dynamic-import", node);
      else if (require) {
        if (hasRequireBinding) unrecognized.push({ kind: "require-shadowing-possible", ...location(node, source) });
        else record(node.arguments[0], "require", node);
      }
    }
    compiler.forEachChild(node, visit);
  }
  visit(source);
  return { imports, unrecognized };
}

function isTypeOnlyImport(node: ts.ImportDeclaration) {
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name) return false;
  return Boolean(clause.namedBindings && ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((element) => element.isTypeOnly));
}

function isTypeOnlyExport(node: ts.ExportDeclaration) {
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  return Boolean(clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((element) => element.isTypeOnly));
}

/** Recognize stylesheet links in HTML entry documents and flag inline style blocks. */
export function parseStyleHtmlImportsWith(parseMarkup: typeof parseHtml, contents: string, filename = "index.html"): { imports: StyleImport[]; unrecognized: StyleEffect[]; } {
  void filename;
  const document = parseMarkup(contents, { sourceCodeLocationInfo: true });
  const imports: StyleImport[] = [];
  const unrecognized: StyleEffect[] = [];
  const visit = (node: DefaultTreeAdapterMap["node"]) => {
    if (!("childNodes" in node)) return;
    if (!("tagName" in node)) { node.childNodes.forEach(visit); return; }
    const tagName = node.tagName?.toLowerCase();
    const attrs = new Map((node.attrs ?? []).map(({ name, value }) => [name.toLowerCase(), value]));
    const location = node.sourceCodeLocation?.startTag;
    const point = location
      ? { line: location.startLine, column: location.startCol }
      : { line: 1, column: 1 };
    if (tagName === "link" && (attrs.get("rel") ?? "").split(/\s+/).some((relation) => relation.toLowerCase() === "stylesheet")) {
      const specifier = attrs.get("href");
      if (specifier) imports.push({ specifier, kind: "html-link", ...point });
      else unrecognized.push({ kind: "html-link-missing-href", ...point });
    }
    if (tagName === "style") unrecognized.push({ kind: "html-inline-style", ...point });
    for (const child of node.childNodes ?? []) visit(child);
    if ("content" in node && node.content) visit(node.content);
  };
  visit(document);
  return { imports, unrecognized };
}
