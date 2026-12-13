import { describe, expect, it } from "vitest";
import { parseDocument, stringify } from "yaml";

import { collectYamlAnchors } from "#src/features/analysis/infrastructure/operation-contracts/yaml.js";
import { evaluateYamlAnchors } from "#src/features/architecture/domain/operation-contracts/yaml.js";

describe("evaluateYamlAnchors", () => {
  it("reports duplicate names only inside the same document using TOOLING-013 values", () => {
    expect(evaluateYamlAnchors([
      { anchor: "a6", documentIndex: 0, line: 2, column: 8 },
      { anchor: "a6", documentIndex: 0, line: 5, column: 14 },
      { anchor: "a6", documentIndex: 1, line: 8, column: 7 },
      { anchor: "a10", documentIndex: 0, line: 10, column: 8 },
      { anchor: "a10", documentIndex: 0, line: 12, column: 8 },
    ])).toEqual([
      { line: 5, column: 14, values: { anchor: "a6", location: "line 5, column 14", firstLocation: "line 2, column 8" } },
      { line: 12, column: 8, values: { anchor: "a10", location: "line 12, column 8", firstLocation: "line 10, column 8" } },
    ]);
  });

  it("keeps resolved values stable through a parse and regeneration round trip", () => {
    const source = "base: &base\n  packages: [browser, node]\nclient: *base\nserver: *base\n";
    const parsed = parseDocument(source);
    const before: unknown = parsed.toJS();
    const regenerated = stringify(parsed);
    const after: unknown = parseDocument(regenerated).toJS();

    expect(after).toEqual(before);
    expect(evaluateYamlAnchors(collectYamlAnchors(regenerated))).toEqual([]);
  });
});
