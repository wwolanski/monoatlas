// Oxlint 1.96 can ignore ESLint disable directives through configuration.
// Its own directives and inline global declarations still change lint results.
const directive = /^\s*(?:oxlint-(?:disable(?:-next-line|-line)?|enable)\b|(?:globals?|exported)\b)/u;

interface SourceComment { type: string; value: string; }
interface ParseError { message: string; lineNumber?: number; column?: number; }
interface LintParseErrorResult {
  filePath: string;
  messages: Array<{ ruleId: null; fatal: true; severity: 2; message: string; line?: number; column?: number }>;
}
interface Parser {
  name?: string;
  parse?: (source: string, options: Record<string, unknown>) => unknown;
  parseForESLint?: (source: string, options: Record<string, unknown>) => { ast: { comments?: SourceComment[] } };
}
interface LanguageOptions {
  parser: Parser;
  ecmaVersion?: string | number;
  sourceType?: string;
  parserOptions?: Record<string, unknown>;
}

function parseError(value: unknown): ParseError | null {
  if (value instanceof Error) {
    const candidate = value as Error & { lineNumber?: unknown; column?: unknown };
    return { message: candidate.message,
      ...(Number.isInteger(candidate.lineNumber) ? { lineNumber: candidate.lineNumber as number } : {}),
      ...(Number.isInteger(candidate.column) ? { column: candidate.column as number } : {}) };
  }
  if (value && typeof value === "object" && "message" in value && typeof value.message === "string") {
    return { message: value.message };
  }
  return null;
}

export function hasOxlintInlineConfiguration(comments: readonly SourceComment[]): boolean {
  return comments.some(({ type, value }) =>
    (type === "Block" || type === "Line") && directive.test(value) &&
    (type === "Block" || /^\s*oxlint-/u.test(value)));
}

export function lintSourceError(filePath: string, error: ParseError, prefix = "Parsing error: "): LintParseErrorResult {
  return { filePath, messages: [{
    ruleId: null, fatal: true, severity: 2, message: `${prefix}${error.message}`,
    ...(Number.isInteger(error.lineNumber) ? { line: error.lineNumber } : {}),
    ...(Number.isInteger(error.column) ? { column: error.column } : {}),
  }] };
}

export function inspectOxlintSource(file: string, source: string,
  { parser, ecmaVersion, sourceType, parserOptions = {} }: LanguageOptions): { inlineConfiguration?: boolean; invalid?: LintParseErrorResult } {
  const mayHaveDirective = /\b(?:oxlint-(?:disable|enable)|globals?|exported)\b/u.test(source);
  const espree = parser.name === "espree";
  if (!espree && !mayHaveDirective) return {};
  const syntaxOptions = { ...parserOptions, ecmaVersion, sourceType, comment: mayHaveDirective };
  if (!espree) Object.assign(syntaxOptions, { filePath: file, project: false, projectService: false, programs: undefined });
  try {
    // Validate JS with the declared grammar. Oxlint's inferred source type
    // accepts constructs such as a top-level return in an ES module.
    const text = source.replace(/^\uFEFF/u, "");
    const ast = espree ? parser.parse?.(text, syntaxOptions) : parser.parseForESLint?.(text, syntaxOptions).ast;
    if (!ast || typeof ast !== "object" || !("comments" in ast) || !Array.isArray(ast.comments)) return {};
    const rawComments: unknown[] = ast.comments;
    const comments = rawComments.filter((comment): comment is SourceComment => comment !== null && typeof comment === "object" &&
      "type" in comment && typeof comment.type === "string" && "value" in comment && typeof comment.value === "string");
    const inlineConfiguration = mayHaveDirective && hasOxlintInlineConfiguration(comments);
    return { inlineConfiguration };
  } catch (failure) {
    const error = parseError(failure);
    if (!error) throw failure;
    if (!(failure instanceof SyntaxError) && !Number.isInteger(error.lineNumber)) throw failure;
    return { invalid: lintSourceError(file, error) };
  }
}
