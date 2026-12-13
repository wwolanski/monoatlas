import { describe, expect, it } from "vitest";

import {
  domainStateFramework,
  domainApplicationStore,
  featureAppComposition,
  pureCodeSharedUi,
  uiTransport,
  selectedIntegration,
  integrationRole,
} from "#src/features/rules/domain/registry/architecture/boundary-successors.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("architecture boundary successors", () => {
  it.each([
    [domainStateFramework, "BOUNDARY-014"],
    [domainApplicationStore, "BOUNDARY-015"],
    [featureAppComposition, "BOUNDARY-021"],
    [pureCodeSharedUi, "BOUNDARY-022"],
    [uiTransport, "BOUNDARY-023"],
    [selectedIntegration, "BOUNDARY-024"],
    [integrationRole, "BOUNDARY-025"],
  ])("publishes %s as a stable boundary requirement", (definition, code) => {
    const provider = code === "BOUNDARY-024" || code === "BOUNDARY-025" ? "monoatlas" : "eslint-plugin-boundaries";
    const integration = provider === "monoatlas" ? "custom-eslint-rule" : "eslint-plugin";
    expectRegistryRule(definition, {
      code, provider, certainty: "deterministic", defaultSeverity: "error",
      executors: [expect.objectContaining({ provider, integration })],
    });
    expect(definition.executors[0]?.rule).toEqual(expect.any(String));
    expect(definition.subject).toBe("dependency-edge");
    expect(definition.fix).toBeTruthy();
  });
});
