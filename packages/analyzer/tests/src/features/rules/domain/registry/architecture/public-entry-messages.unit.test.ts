import { describe, expect, it } from "vitest";

import { publicEntryMessages } from "#src/features/rules/domain/registry/architecture/public-entry-messages.js";

describe("public entry messages", () => {
  it("adds entrypoint and facade choices to the corresponding public API requirements", () => {
    expect(publicEntryMessages.passThrough.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "rules.BOUNDARY-007.options.entrypoints", "applications.<id>.architecture.entries.public", "packages.<id>.architecture.decisions.layout",
    ]));
    expect(publicEntryMessages.publicApiWildcardExport.configuration.inputs.map(({ path }) => path)).toContain(
      "packages.<id>.architecture.decisions.facade.explicitExports",
    );
    expect(publicEntryMessages.publicApiExportAlias.configuration.inputs.map(({ path }) => path)).toContain(
      "packages.<id>.architecture.decisions.facade.stableNames",
    );
  });
});
