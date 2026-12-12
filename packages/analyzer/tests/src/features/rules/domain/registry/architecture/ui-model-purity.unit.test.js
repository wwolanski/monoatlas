import { describe, expect, it } from "vitest";

import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("UI model policy successors", () => {
  it("publishes split purity and structural boundary requirements", () => {
    expectRegistryRule(architectureMessages.selectorInputMutation, {
      code: "PURITY-002", provider: "monoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/selector-input-mutation", messageIds: ["mutation"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-selectors.js" },
        { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-input-mutation", messageIds: ["mutation"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-purity.js" },
      ],
    });
    expectRegistryRule(architectureMessages.selectorExternalEffects, {
      code: "PURITY-001", provider: "monoatlas", certainty: "deterministic", defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/selector-external-effects", messageIds: ["effect"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-selectors.js" },
        { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-external-effects", messageIds: ["effect"], file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-purity.js" },
      ],
    });
    expect(architectureMessages.uiModelRuntimeBoundary).toMatchObject({ code: "BOUNDARY-033", subject: "dependency-edge" });
    expect(architectureMessages.uiFormatterMapperBoundary).toMatchObject({
      code: "BOUNDARY-034",
      subject: "dependency-edge",
      summary: "UI formatters must not have value dependencies on UI mappers.",
    });
  });
});
