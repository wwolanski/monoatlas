import { describe, expect, it } from "vitest";

import { catalog, semanticIcons } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";

describe("catalog semantic icon presentation", () => {
  it("maps the Explicit ports extension and injected-operation example icons", () => {
    expect(semanticIcons[catalog.extensions["ports-and-adapters"].identity.icon]).toBeDefined();
    expect(semanticIcons[catalog.examples["injected-operation"].identity.icon]).toBeDefined();
  });
});
