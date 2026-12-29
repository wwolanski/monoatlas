import { type Alias, isAlias, isMap, isNode, isScalar, isSeq, LineCounter, parseDocument, Parser } from "yaml";

import type { ArchitectureYamlFacts } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";

/** Read anchor definition tokens before YAML composition resolves aliases. */
export function collectYamlAnchors(text: string): { anchor: string; documentIndex: number; line: number; column: number; }[] {
  if (typeof text !== "string") throw new TypeError("YAML anchor collection requires source text.");

  const lineCounter = new LineCounter();
  const documents = [...new Parser(lineCounter.addNewLine).parse(text)];
  const facts: { anchor: string; documentIndex: number; line: number; column: number }[] = [];

  documents.forEach((document, documentIndex) => {
    const visit = (token: unknown) => {
      if (!token || typeof token !== "object") return;
      if ("type" in token && "source" in token && "offset" in token && typeof token.offset === "number" && token.type === "anchor" && typeof token.source === "string" && token.source.startsWith("&")) {
        const { line, col: column } = lineCounter.linePos(token.offset);
        facts.push({ anchor: token.source.slice(1), documentIndex, line, column });
      }
      for (const value of Object.values(token)) {
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === "object") visit(value);
      }
    };
    visit(document);
  });

  return facts;
}

/** Recognize configuration declarations and alias references at their logical mount path. */
export function collectYamlArchitecture(text: string, mount: readonly (string | number)[]): ArchitectureYamlFacts {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter, customTags: [{ tag: "!include", resolve: (value: string) => value }] });
  const positions = new Map<string, { line: number; column: number }>();
  const nodes = new Map<unknown, readonly string[]>();
  const aliases: { node: Alias; keys: readonly string[]; line: number; column: number }[] = [];
  function walk(node: unknown, keys: readonly string[]) {
    if (!isNode(node)) return;
    nodes.set(node, keys);
    if (node.range) {
      const { line, col: column } = lineCounter.linePos(node.range[0]);
      positions.set(JSON.stringify(keys), { line, column });
      if (isAlias(node)) aliases.push({ node, keys, line, column });
    }
    if (isMap(node)) for (const { key, value } of node.items) {
      if (isScalar(key) && typeof key.value === "string") walk(value, [...keys, key.value]);
    }
    if (isSeq(node)) node.items.forEach((value, index) => walk(value, [...keys, String(index)]));
  }
  walk(document.contents, mount.map(String));
  return { kind: "architecture-yaml", positions, aliases: aliases.flatMap(({ node, keys, line, column }) => {
    const anchorKeys = nodes.get(node.resolve(document));
    return anchorKeys ? [{ anchor: node.source, keys, anchorKeys, line, column }] : [];
  }) };
}
