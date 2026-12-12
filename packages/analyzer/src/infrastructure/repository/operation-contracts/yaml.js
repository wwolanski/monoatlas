import { LineCounter, Parser } from "yaml";

/** Read anchor definition tokens before YAML composition resolves aliases. */
export function collectYamlAnchors(text) {
  if (typeof text !== "string") throw new TypeError("YAML anchor collection requires source text.");

  const lineCounter = new LineCounter();
  const documents = [...new Parser(lineCounter.addNewLine).parse(text)];
  const facts = [];

  documents.forEach((document, documentIndex) => {
    const visit = (token) => {
      if (!token || typeof token !== "object") return;
      if (token.type === "anchor" && typeof token.source === "string" && token.source.startsWith("&")) {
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
