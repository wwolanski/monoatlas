import { describe, expect, it } from "vitest";

import {
  createControlledBoundariesRule,
} from "@/infrastructure/eslint/controlled-boundaries.js";

describe("controlled boundaries no-op fast path", () => {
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
    });

    expect(visitor).toEqual({});
  });
});
