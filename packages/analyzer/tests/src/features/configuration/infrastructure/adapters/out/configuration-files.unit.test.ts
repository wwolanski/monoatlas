import { describe, expect, it } from "vitest";

import { collectYamlAnchors } from "#src/features/analysis/infrastructure/adapters/out/operation-contracts/yaml.js";
import { evaluateYamlAnchors } from "#src/features/architecture/domain/operation-contracts/yaml.js";
import { patchConfigurationFiles, readConfigurationFiles } from "#src/features/configuration/infrastructure/adapters/out/configuration-files.js";

function fileContents(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("Expected YAML text");
  return value;
}

describe("configuration anchor regeneration", () => {
  it("writes repeated scalar values added to a sequence without treating String.anchor as a YAML anchor", () => {
    const config = readConfigurationFiles(() => "owners: []\n");
    const [{ contents }] = patchConfigurationFiles(config, { owners: ["sales", "money"] });
    expect(readConfigurationFiles(() => fileContents(contents)).parsed).toEqual({ owners: ["sales", "money"] });
  });

  it("preserves earlier and later aliases without colliding with an existing suffix", () => {
    const source = [
      "both: &a6 [browser, node]", "copy: *a6", "client: &a6 [browser]", "second: *a6",
      "tooling: &a6-2 [tooling]", "third: *a6-2", "revision: 1", "",
    ].join("\n");
    const config = readConfigurationFiles(() => source);
    expect(evaluateYamlAnchors(collectYamlAnchors(source))).toHaveLength(1);
    const parsed: unknown = config.parsed;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new TypeError("Expected YAML mapping");
    const target = { ...parsed, revision: 2 };
    const [{ contents }] = patchConfigurationFiles(config, target);
    expect(evaluateYamlAnchors(collectYamlAnchors(contents))).toEqual([]);
    const next = readConfigurationFiles(() => fileContents(contents));
    expect(next.parsed).toEqual(target);
    expect(next.parsed).toMatchObject({ copy: ["browser", "node"], second: ["browser"], third: ["tooling"] });
    expect(patchConfigurationFiles(next, target)).toEqual([]);
  });
});
