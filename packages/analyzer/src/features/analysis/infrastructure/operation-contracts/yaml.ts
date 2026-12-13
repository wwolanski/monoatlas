import { LineCounter, Parser } from "yaml";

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
