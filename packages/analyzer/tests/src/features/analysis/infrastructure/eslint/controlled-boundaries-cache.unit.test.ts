import { DEPENDENCY_RELATIONSHIPS_MAP, ORIGINS_MAP } from "@boundaries/elements";
import { describe, expect, it } from "vitest";

import {
  createControlledBoundariesRule,
} from "#src/features/analysis/infrastructure/eslint/controlled-boundaries.js";

describe("controlled boundaries no-op fast path", () => {
  it("keeps the upstream dependency markers used by the policy adapter", () => {
    expect(ORIGINS_MAP.LOCAL).toBe("local");
    expect(DEPENDENCY_RELATIONSHIPS_MAP.INTERNAL).toBe("internal");
  });

  it("returns an empty visitor when all policies are filtered from an allowing rule", () => {
    const rule = createControlledBoundariesRule({
      root: process.cwd(),
      ruleControls: { "BOUNDARY-007": false },
    });

    const visitor = rule.create({
      filename: "src/features/canvas/components/Toolbar.tsx",
      options: [
        {
          default: "allow",
          policies: [
            {
              message: "BOUNDARY-007: Cross-module deep import is forbidden.",
            },
          ],
        },
      ],
    } as Parameters<typeof rule.create>[0]);

    expect(visitor).toEqual({});
  });
});
