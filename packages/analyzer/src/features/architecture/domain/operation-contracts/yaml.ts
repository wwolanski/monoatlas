interface YamlAnchorFact {
  anchor?: unknown;
  documentIndex?: number;
  line: number;
  column: number;
}

const location = ({ line, column }: Pick<YamlAnchorFact, "line" | "column">): string => `line ${line}, column ${column}`;

/** Report repeated anchor names within each YAML document. */
export function evaluateYamlAnchors(facts: readonly YamlAnchorFact[] = []): { line: number; column: number; values: { anchor: string; location: string; firstLocation: string; }; }[] {
  const firstByDocument = new Map<number, Map<string, YamlAnchorFact>>();
  const issues: { line: number; column: number; values: { anchor: string; location: string; firstLocation: string } }[] = [];

  for (const fact of facts) {
    if (typeof fact.anchor !== "string") continue;
    const documentIndex = fact.documentIndex ?? 0;
    let firstByAnchor = firstByDocument.get(documentIndex);
    if (!firstByAnchor) firstByDocument.set(documentIndex, firstByAnchor = new Map<string, YamlAnchorFact>());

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
