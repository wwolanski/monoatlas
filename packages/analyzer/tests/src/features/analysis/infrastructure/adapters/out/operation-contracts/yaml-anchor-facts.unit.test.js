import { describe, expect, it } from "vitest";

import { collectYamlAnchors } from "#src/features/analysis/infrastructure/adapters/out/operation-contracts/yaml.js";

describe("collectYamlAnchors", () => {
  it("collects anchor definitions with source locations before alias resolution", () => {
    const facts = collectYamlAnchors([
      "base: &shared",
      "  items: [one, two]",
      "copy: *shared",
      "# &ignored is only a comment",
      "duplicate: &shared value",
      "---",
      "other-document: &shared value",
    ].join("\n"));

    expect(facts).toEqual([
      { anchor: "shared", documentIndex: 0, line: 1, column: 7 },
      { anchor: "shared", documentIndex: 0, line: 5, column: 12 },
      { anchor: "shared", documentIndex: 1, line: 7, column: 17 },
    ]);
  });

  it("does not infer anchor definitions from quoted scalar text", () => {
    expect(collectYamlAnchors('literal: "&a"\nsingle: \'*a\'\n')).toEqual([]);
  });
});
