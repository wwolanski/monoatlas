const location = ({ line, column }) => `line ${line}, column ${column}`;

/** Report repeated anchor names within each YAML document. */
export function evaluateYamlAnchors(facts = []) {
  const firstByDocument = new Map();
  const issues = [];

  for (const fact of facts) {
    if (!fact || typeof fact.anchor !== "string") continue;
    const documentIndex = fact.documentIndex ?? 0;
    let firstByAnchor = firstByDocument.get(documentIndex);
    if (!firstByAnchor) firstByDocument.set(documentIndex, firstByAnchor = new Map());

    const first = firstByAnchor.get(fact.anchor);
    if (first) {
      issues.push({
        line: fact.line,
        column: fact.column,
        values: {
          anchor: fact.anchor,
          location: location(fact),
          firstLocation: location(first),
        },
      });
    } else {
      firstByAnchor.set(fact.anchor, fact);
    }
  }

  return issues;
}
