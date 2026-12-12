// Oxlint 1.96 can ignore ESLint disable directives through configuration.
// Its own directives and inline global declarations still change lint results.
const directive = /^\s*(?:oxlint-(?:disable(?:-next-line|-line)?|enable)\b|(?:globals?|exported)\b)/u;

export function hasOxlintInlineConfiguration(comments) {
  return comments.some(({ type, value }) =>
    (type === "Block" || type === "Line") && directive.test(value) &&
    (type === "Block" || /^\s*oxlint-/u.test(value)));
}

export function lintSourceError(filePath, error, prefix = "Parsing error: ") {
  return { filePath, messages: [{
    ruleId: null, fatal: true, severity: 2, message: `${prefix}${error.message}`,
    ...(Number.isInteger(error.lineNumber) ? { line: error.lineNumber } : {}),
    ...(Number.isInteger(error.column) ? { column: error.column } : {}),
  }] };
}

export function inspectOxlintSource(file, source, { parser, ecmaVersion, sourceType, parserOptions }) {
  const mayHaveDirective = /\b(?:oxlint-(?:disable|enable)|globals?|exported)\b/u.test(source);
  const espree = parser.name === "espree";
  if (!espree && !mayHaveDirective) return {};
  const syntaxOptions = { ...parserOptions, ecmaVersion, sourceType, comment: mayHaveDirective };
  if (!espree) Object.assign(syntaxOptions, { filePath: file, project: false, projectService: false, programs: undefined });
  try {
    // Validate JS with the declared grammar. Oxlint's inferred source type
    // accepts constructs such as a top-level return in an ES module.
    const text = source.replace(/^\uFEFF/u, "");
    const ast = espree ? parser.parse(text, syntaxOptions) : parser.parseForESLint(text, syntaxOptions).ast;
    const inlineConfiguration = mayHaveDirective && hasOxlintInlineConfiguration(ast.comments ?? []);
    return { inlineConfiguration };
  } catch (error) {
    if (!(error instanceof SyntaxError) && !Number.isInteger(error.lineNumber)) throw error;
    return { invalid: lintSourceError(file, error) };
  }
}
