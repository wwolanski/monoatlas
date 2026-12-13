import { describe, expect, it } from "vitest";

import {
  createSeedDesign,
  createSeedProject,
  getArchitectureImportProjection,
  resolveArchitectureImportModel,
} from "#src/public/architecture.js";

function model(options = {}) {
  const project = createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root: "client" } },
    featureNames: ["orders", "cart"],
    ...options,
  }));
  const nodes = [...new Map([...project.references.flatMap((reference) => reference.nodes), ...project.entries]
    .map((node) => [node.path, node])).values()];
  return resolveArchitectureImportModel({ references: project.references, nodes });
}

function target(importModel: ReturnType<typeof model>, source: string, destination: string) {
  return getArchitectureImportProjection(importModel, source).targets.find((entry) => entry.path === destination);
}

describe("ports-and-adapters import projection", () => {
  it("uses the shared evaluator for ports, technical integration and adapter privacy", () => {
    const importModel = model({ architecture: { extensions: { "ports-and-adapters": true } } });
    expect(target(importModel,
      "client/src/features/orders/application/ports",
      "client/src/features/orders/application/use-cases"))
      .toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-040"] });
    expect(target(importModel,
      "client/src/features/orders/infrastructure/storage",
      "client/src/features/orders/application/use-cases"))
      .toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-039", "BOUNDARY-041"] });
    expect(target(importModel,
      "client/src/features/orders/ui",
      "client/src/features/orders/infrastructure/adapters"))
      .toMatchObject({ status: "forbidden", ruleIds: expect.arrayContaining(["BOUNDARY-006", "BOUNDARY-042"]) });
    expect(target(importModel,
      "client/src/features/orders/composition",
      "client/src/features/orders/infrastructure/adapters"))
      .toMatchObject({ status: "allowed", ruleIds: [] });
  });

  it("keeps activation owner-scoped and follows renamed layer paths", () => {
    const importModel = model({ architecture: {
      layers: { application: "usecases", infrastructure: "integrations" },
      extensions: { "ports-and-adapters": true },
      features: { orders: { extensions: { "ports-and-adapters": false } } },
    } });
    expect(target(importModel,
      "client/src/features/orders/integrations/storage",
      "client/src/features/orders/usecases"))
      .not.toMatchObject({ ruleIds: expect.arrayContaining(["BOUNDARY-041"]) });
    expect(target(importModel,
      "client/src/features/cart/integrations/storage",
      "client/src/features/cart/usecases"))
      .toMatchObject({ status: "forbidden", ruleIds: expect.arrayContaining(["BOUNDARY-041"]) });
  });

  it("does not activate new obligations when ports-and-adapters is off", () => {
    const importModel = model();
    expect(target(importModel,
      "client/src/features/orders/infrastructure/storage",
      "client/src/features/orders/application/use-cases"))
      .not.toMatchObject({ ruleIds: expect.arrayContaining(["BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042"]) });
  });

  it("projects direction checks for their selected owner and summarizes both child directions", () => {
    const importModel = model({ architecture: { extensions: { "ports-and-adapters": true },
      features: { orders: { decisions: { "ports-and-adapters-layout": "directional" } } },
    } });
    const orders = "client/src/features/orders";
    const source = `${orders}/infrastructure/adapters/in`;
    expect(target(importModel, source, `${orders}/application/ports/in`))
      .toMatchObject({ status: "allowed", ruleIds: [] });
    expect(target(importModel, source, `${orders}/application/ports/out`))
      .toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-059"] });
    expect(target(importModel, source, `${orders}/application/ports`))
      .toMatchObject({ status: "partial", ruleIds: ["BOUNDARY-039", "BOUNDARY-059"] });
    const cart = "client/src/features/cart";
    expect(target(importModel, `${cart}/infrastructure/adapters`, `${cart}/application/ports`))
      .toMatchObject({ status: "allowed", ruleIds: [] });
  });
});
