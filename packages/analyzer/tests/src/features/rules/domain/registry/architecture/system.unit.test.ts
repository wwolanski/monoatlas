import { describe, expect, it } from "vitest";

import { systemMessages } from "#src/features/rules/domain/registry/architecture/system.js";
import { validateRuleRegistry } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("system contract rule registry", () => {
  it("registers separate contracts for system boundaries, access declarations and JWT verification", () => {
    expect(Object.keys(systemMessages).sort()).toEqual([
      "API-008", "API-009", "ARTIFACT-001", "AUTH-001", "AUTH-002", "ENV-001", "ENV-002",
    ]);
    expect(systemMessages["AUTH-001"].details.join(" ")).toMatch(/does not verify authentication middleware/i);
    expect(systemMessages["AUTH-002"].summary).toMatch(/verify the request token/i);
    expect(systemMessages["API-008"].summary).toMatch(/canonical schema exports/i);
    expect(systemMessages["API-009"].summary).toMatch(/supported contract version/i);
    expect(systemMessages["ARTIFACT-001"].summary).toMatch(/current fingerprint/i);
    expect(systemMessages["ENV-001"].summary).toMatch(/secret environment key/i);
    expect(systemMessages["ENV-002"].summary).toMatch(/environment keys declared public/i);
    expect(systemMessages["HTTP-007"]).toBeUndefined();
  });

  it("satisfies the complete registry contract without adding a new subject enum", () => {
    expect(() => validateRuleRegistry(lintMessageRegistry)).not.toThrow();
    expect(new Set(Object.values(systemMessages).map(({ subject }) => subject)).size).toBeGreaterThan(0);
  });
});
