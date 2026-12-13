import { expect, expectTypeOf, it } from "vitest";

import type { RuleInspection } from "#src/features/rules/domain/registry/static-inspection.types.js";
import { inspectRule, lintMessageRegistry } from "@monoatlas/analyzer/registry";

it("describes independent enabled-by-default controls in rule inspection", () => {
  type Configuration = RuleInspection["configuration"];
  for (const id of ["TYPE-001", "TYPE-003", "TYPE-004"]) {
    const control = inspectRule(lintMessageRegistry, id).configuration;
    expect(control.defaults.enabled).toBe(true);
    expect(control.schema.oneOf[1].required).toEqual(["enabled", "severity", "exceptions", "options"]);
  }
  expectTypeOf<Configuration["defaults"]["enabled"]>().toEqualTypeOf<true>();
  expectTypeOf<Configuration["schema"]["oneOf"][0]["type"]>().toEqualTypeOf<"boolean">();
  expectTypeOf<keyof Configuration["schema"]["oneOf"][1]["properties"]>()
    .toEqualTypeOf<"enabled" | "severity" | "exceptions" | "options">();
});
