import path from "node:path";

import ts from "typescript";

const JS_EXTENSIONS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);
const SCENARIO_PLACEHOLDERS = new Set(["todo", "tbd", "fixme", "placeholder", "n/a"]);

interface CommentRecord { start: number; end: number; text: string; kind: "line" | "block" }
interface Target { owner: string; unit?: string; responsibility?: string }

export function sourceLanguage(file: string): "javascript" | "python" | "csharp" | "unknown" {
  const extension = path.extname(file).toLowerCase();
  if (JS_EXTENSIONS.has(extension)) return "javascript";
  if (extension === ".py") return "python";
  if (extension === ".cs") return "csharp";
  return "unknown";
}

function commentRecords(source: string, language: string, file: string, suppliedSourceFile: ts.SourceFile | null = null) {
  if (language === "javascript") {
    const kind = /\.[cm]?jsx?$/i.test(file) || /\.[cm]?tsx?$/i.test(file) ?
      /\.[cm]?(?:j|t)sx$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS : ts.ScriptKind.TS;
    const variant = kind === ts.ScriptKind.TSX ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard;
    // Reuse only a compatible parse: extension casing can select a different JSX
    // mode in runner recognition, and JSX text must never become metadata comments.
    const sourceFile = suppliedSourceFile?.languageVariant === variant ? suppliedSourceFile
      : ts.createSourceFile(file || "scenario.ts", source, ts.ScriptTarget.Latest, true, kind);
    const excluded: { start: number; end: number }[] = [];
    const opaqueKinds = new Set([
      ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral,
      ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
      ts.SyntaxKind.RegularExpressionLiteral, ts.SyntaxKind.JsxText,
    ]);
    const collectOpaque = (node: ts.Node) => {
      if (opaqueKinds.has(node.kind)) {
        excluded.push({ start: node.getStart(sourceFile), end: node.getEnd() });
        return;
      }
      ts.forEachChild(node, collectOpaque);
    };
    collectOpaque(sourceFile);
    excluded.sort((left, right) => left.start - right.start);
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false,
      kind === ts.ScriptKind.TSX ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard, source);
    const records: CommentRecord[] = [];
    // A standalone scanner cannot resume template text after an interpolation
    // without parser context. Skip only literal spans, leaving expressions visible.
    let index = 0;
    for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
      const start = scanner.getTokenPos();
      while (index < excluded.length && excluded[index].end <= start) index++;
      const literal = excluded[index];
      if (literal && literal.start <= start) {
        scanner.resetTokenState(literal.end);
        continue;
      }
      if (token === ts.SyntaxKind.MultiLineCommentTrivia || token === ts.SyntaxKind.SingleLineCommentTrivia) {
        const end = scanner.getTextPos();
        records.push({ start, end, text: source.slice(start, end), kind: token === ts.SyntaxKind.MultiLineCommentTrivia ? "block" : "line" });
      }
    }
    return { records, sourceFile };
  }
  const records = language === "python" ? pythonCommentRecords(source) : language === "csharp" ? csharpCommentRecords(source) : [];
  return { records, sourceFile: null };
}

function pythonCommentRecords(source: string) {
  const records: CommentRecord[] = [];
  let quote = null;
  let triple = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (triple && source.startsWith(quote.repeat(3), index)) { index += 2; quote = null; triple = false; continue; }
      if (!triple && character === quote) quote = null;
      else if (!triple && character === "\n") quote = null;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      triple = source.startsWith(character.repeat(3), index);
      if (triple) index += 2;
      continue;
    }
    if (character === "#") {
      const start = index;
      while (index < source.length && source[index] !== "\n") index += 1;
      records.push({ start, end: index, text: source.slice(start, index), kind: "line" });
    }
  }
  return joinAdjacentLineComments(source, records);
}

function csharpCommentRecords(source: string) {
  const records: CommentRecord[] = [];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "@" && source[index + 1] === '"') { index = skipQuotedString(source, index + 1, '"', true); continue; }
    if (source[index] === "@" && source[index + 1] === "$" && source[index + 2] === '"') { index = skipQuotedString(source, index + 2, '"', true); continue; }
    if (source[index] === "'" || source[index] === '"') { index = skipQuotedString(source, index, source[index], false); continue; }
    if (source.startsWith("//", index)) {
      const start = index;
      while (index < source.length && source[index] !== "\n") index += 1;
      records.push({ start, end: index, text: source.slice(start, index), kind: "line" });
      continue;
    }
    if (source.startsWith("/*", index)) {
      const start = index;
      const close = source.indexOf("*/", index + 2);
      index = close < 0 ? source.length - 1 : close + 1;
      records.push({ start, end: index + 1, text: source.slice(start, index + 1), kind: "block" });
    }
  }
  return joinAdjacentLineComments(source, records);
}

function skipQuotedString(source: string, quoteStart: number, quote: string, verbatim: boolean) {
  let quoteCount = 1;
  while (source[quoteStart + quoteCount] === quote) quoteCount += 1;
  const raw = quote === '"' && quoteCount >= 3;
  for (let index = quoteStart + quoteCount; index < source.length; index += 1) {
    if (raw && source.startsWith(quote.repeat(quoteCount), index)) return index + quoteCount - 1;
    if (!raw && source[index] === quote) {
      if (verbatim && source[index + 1] === quote) { index += 1; continue; }
      if (!verbatim && source[index - 1] === "\\") continue;
      return index;
    }
    if (!raw && !verbatim && source[index] === "\\") index += 1;
  }
  return source.length - 1;
}

function joinAdjacentLineComments(source: string, records: CommentRecord[]) {
  const joined: CommentRecord[] = [];
  for (const record of records) {
    const previous = joined.at(-1);
    const between = previous ? source.slice(previous.end, record.start) : null;
    if (previous?.kind === "line" && record.kind === "line" && /^(?:\r?\n)[\t ]*$/.test(between ?? "")) {
      previous.end = record.end;
      previous.text = `${previous.text}${between}${record.text}`;
    } else joined.push({ ...record });
  }
  return joined;
}

function cleanComment(record: CommentRecord) {
  return record.text
    .replace(/^\s*\/\*\*?/, "").replace(/\*\/\s*$/, "")
    .split(/\r?\n/).map((line) => line.replace(/^\s*(?:\*|\/\/\/|\/\/|#)\s?/, "").trim()).join("\n");
}

function parseTarget(value: string) {
  const parts = value.split("#");
  const owner = parts.shift() ?? "";
  if (!/^(?:application|package|technical):[a-z][a-z0-9-]*$/.test(owner ?? "") && owner !== "repository") return null;
  const result: Target = { owner };
  let lastRank = 0;
  for (const part of parts) {
    const unit = part.match(/^unit:([a-zA-Z][a-zA-Z0-9_-]*)$/);
    const responsibility = part.match(/^responsibility:([A-Za-z0-9._/-]+)$/);
    const rank = unit ? 1 : responsibility ? 2 : 0;
    if (!rank || rank <= lastRank || (responsibility && (responsibility[1].startsWith("/") || responsibility[1].split("/").some((segment) => !segment || segment === "." || segment === "..")))) return null;
    lastRank = rank;
    if (unit) result.unit = unit[1];
    if (responsibility) result.responsibility = responsibility[1];
  }
  if (owner === "repository" && (result.unit || result.responsibility)) return null;
  return result;
}

function looksLikePreamble(record: CommentRecord) {
  const text = record.text.trim();
  return /^#!|@license\b|\blicense\b|^#\s*(?:coding[:=]|-\*-.*coding|noqa\b|type:\s*ignore\b|pylint:|mypy:|flake8:)|^\/\*!|^\/\*\s*eslint(?:-|\s)|^\/\/\s*(?:eslint(?:-|\s)|<reference\b|@ts-(?:check|nocheck|expect-error|ignore))/i.test(text);
}

function firstCodePosition(sourceFile: ts.SourceFile | null, source: string, language: string, records: CommentRecord[]) {
  if (sourceFile) return sourceFile.statements.length ? sourceFile.statements[0].getStart(sourceFile) : Infinity;
  const ranges = records.map(({ start, end }) => [start, end]);
  for (let index = 0; index < source.length; index += 1) {
    if (/\s/.test(source[index])) continue;
    const containing = ranges.find(([start, end]) => index >= start && index < end);
    if (containing) { index = containing[1] - 1; continue; }
    const lineStart = source.lastIndexOf("\n", index - 1) + 1;
    const lineEnd = source.indexOf("\n", index);
    const line = source.slice(lineStart, lineEnd < 0 ? source.length : lineEnd).trim();
    if (language === "python" && /^#!|^#\s*(?:coding[:=]|-\*-|@license|license\b)/i.test(line)) continue;
    if (language === "csharp" && /^#(?:nullable|pragma|define|undef|line|region|endregion)\b/i.test(line)) {
      index = lineEnd < 0 ? source.length : lineEnd;
      continue;
    }
    return index;
  }
  return Infinity;
}

interface EmptyScenarioHeader {
  blocks: never[];
  fields: null;
  facts: { headerCount: 0; positionValid: null; syntaxValid: null; declared: null; targetRefs: never[]; requirementRefs: never[] };
  issues: never[];
}

export function emptyScenarioHeader(): EmptyScenarioHeader {
  return { blocks: [], fields: null,
    facts: { headerCount: 0, positionValid: null, syntaxValid: null, declared: null, targetRefs: [], requirementRefs: [] }, issues: [] };
}

interface ScenarioBlock {
  text: string;
  range: { start: number; end: number };
  fields: Record<string, string>;
  targetRefs: string[];
  parsedTargets: (Target | null)[];
  requirementRefs: string[];
  placeholderFields: Record<string, boolean>;
  tags: { tag: string; value: string }[];
  facts: {
    headerCount: number;
    positionValid: boolean;
    syntaxValid: boolean;
    scenarioId: string | null;
    values: Partial<Record<"expectation" | "flow" | "scenario" | "targets" | "scenarioId", string>>;
    declared: {
      scenarioId: boolean; scenarioIdUnique: boolean | null; targets: boolean;
      scenario: boolean; flow: boolean; expectation: boolean; covers: boolean;
    };
  };
}

type ScenarioHeader = EmptyScenarioHeader | {
  blocks: ScenarioBlock[];
  fields: ScenarioBlock["fields"];
  facts: ScenarioBlock["facts"] & {
    placeholderFields: Record<string, boolean>;
    targetRefs: ({ raw: string } & Partial<Target>)[];
    requirementRefs: string[];
  };
  issues: { code: string; path: string; tag?: string; count?: number }[];
};

/** Parse scenario metadata into facts. It does not assess prose quality or target existence. */
export function parseScenarioHeader(source: string, { file = "", language = sourceLanguage(file), sourceFile: suppliedSourceFile = null }: { file?: string; language?: string; sourceFile?: ts.SourceFile | null } = {}): ScenarioHeader {
  const { records, sourceFile } = commentRecords(source, language, file, suppliedSourceFile);
  const blocks = [];
  const issues = [];
  for (const record of records) {
    const text = cleanComment(record);
    if (!/(?:^|\n)\s*@scenario(?:-id|\s|$)|(?:^|\n)\s*@(?:targets|flow|expect|covers)\b/m.test(text)) continue;
    const values: Record<string, string> = {};
    const rawTags = [];
    let syntaxValid = true;
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes("@")) continue;
      const match = line.match(/^@(\S+)(?:\s+(.+))?$/);
      if (!match) {
        if (/^@/.test(line)) syntaxValid = false;
        continue;
      }
      const [, tag, rawValue = ""] = match;
      if (!["scenario-id", "targets", "scenario", "flow", "expect", "covers"].includes(tag) ||
          Object.hasOwn(values, tag) || !rawValue.trim()) {
        syntaxValid = false;
        issues.push({ code: "invalid-scenario-metadata", tag, path: file });
        continue;
      }
      values[tag] = rawValue.trim();
      rawTags.push({ tag, value: rawValue.trim() });
    }
    if (values["scenario-id"] && !SCENARIO_PLACEHOLDERS.has(values["scenario-id"].trim().toLowerCase()) && !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(values["scenario-id"])) {
      syntaxValid = false;
      issues.push({ code: "invalid-scenario-id", path: file });
    }
    const placeholderFields = Object.fromEntries(Object.entries(values).filter(([, value]) => SCENARIO_PLACEHOLDERS.has(value.trim().toLowerCase())).map(([tag]) => [tag, true]));
    const isPresent = (tag: string) => Boolean(values[tag]?.trim()) && !placeholderFields[tag];
    const targetRefs = isPresent("targets") ? values.targets.split(",").map((item) => item.trim()) : [];
    const parsedTargets = targetRefs.map(parseTarget);
    if (parsedTargets.some((target) => target === null) || targetRefs.some((target) => !target)) {
      syntaxValid = false;
      issues.push({ code: "invalid-target-reference", path: file });
    }
    const requirementRefs = isPresent("covers") ? values.covers.split(",").map((item) => item.trim()) : [];
    if (requirementRefs.some((reference) => !reference)) {
      syntaxValid = false;
      issues.push({ code: "invalid-requirement-reference", path: file });
    }
    const fieldValue = isPresent;
    const valuesForFacts = {
      ...(isPresent("scenario-id") ? { scenarioId: values["scenario-id"] } : {}),
      ...(isPresent("targets") ? { targets: values.targets } : {}),
      ...(isPresent("scenario") ? { scenario: values.scenario } : {}),
      ...(isPresent("flow") ? { flow: values.flow } : {}),
      ...(isPresent("expect") ? { expectation: values.expect } : {}),
    };
    blocks.push({
      text: record.text,
      range: { start: record.start, end: record.end },
      fields: { ...values },
      targetRefs,
      parsedTargets,
      requirementRefs,
      placeholderFields,
      facts: {
        headerCount: 0,
        positionValid: false,
        syntaxValid,
        scenarioId: valuesForFacts.scenarioId ?? null,
        values: valuesForFacts,
        declared: {
          scenarioId: fieldValue("scenario-id"), scenarioIdUnique: null as boolean | null, targets: fieldValue("targets"),
          scenario: fieldValue("scenario"), flow: fieldValue("flow"),
          expectation: fieldValue("expect"), covers: fieldValue("covers"),
        },
      },
      tags: rawTags,
    });
  }
  const headerCount = blocks.length;
  const firstCode = firstCodePosition(sourceFile, source, language, records);
  for (const block of blocks) {
    const before = records.filter((record) => record.start < block.range.start);
    const allowed = before.every(looksLikePreamble);
    block.facts.headerCount = headerCount;
    block.facts.positionValid = block.range.start <= firstCode && allowed;
    if (!block.facts.positionValid) issues.push({ code: "scenario-header-position", path: file });
  }
  if (headerCount > 1) issues.push({ code: "multiple-scenario-headers", path: file, count: headerCount });
  if (headerCount === 0) return emptyScenarioHeader();
  const first = blocks[0];
  return { blocks, fields: first.fields, facts: { ...first.facts, placeholderFields: first.placeholderFields, targetRefs: first.targetRefs.map((raw, index) => ({ raw, ...(first.parsedTargets[index] ?? {}) })), requirementRefs: first.requirementRefs }, issues };
}
