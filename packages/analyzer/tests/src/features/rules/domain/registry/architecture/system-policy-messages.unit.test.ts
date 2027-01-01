import { describe, expect, it } from "vitest";

import { systemPolicyMessages } from "#src/features/rules/domain/registry/architecture/system-policy-messages.js";

describe("system policy messages", () => {
  it("declares resolved hook placement inputs independently of state bindings", () => {
    expect(systemPolicyMessages.uiHookPlacement).toMatchObject({ code: "PLACEMENT-001" });
    expect(systemPolicyMessages.uiHookPlacement.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "architecture.features.<feature>.decisions.ui-hooks", "resolved node.uiRole",
    ]));
  });

  it("retains distinct state selector and storage boundary definitions", () => {
    expect(systemPolicyMessages.selectorInputMutation.code).toBe("PURITY-002");
    expect(systemPolicyMessages.domainStateFramework.code).toBe("BOUNDARY-014");
  });
});
