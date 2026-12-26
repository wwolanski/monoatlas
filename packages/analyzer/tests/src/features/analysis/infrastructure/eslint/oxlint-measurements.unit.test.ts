import { expect, it } from "vitest";

import { readSourceMeasurement } from "#src/features/analysis/infrastructure/eslint/oxlint-measurements.js";

it("keeps unavailable metrics unknown when either the adapter version, wording or bound changes", () => {
  const message = "async function `run` has a complexity of 26. Maximum allowed is 25.";
  expect(readSourceMeasurement("1.96.0", "QUALITY-010", message, 25)).toEqual({ value: 26, max: 25 });
  for (const result of [
    readSourceMeasurement("1.96.1", "QUALITY-010", message, 25),
    readSourceMeasurement("1.96.0", "QUALITY-010", "complexity: 26", 25),
    readSourceMeasurement("1.96.0", "QUALITY-010", message, 27),
    readSourceMeasurement("1.96.0", "QUALITY-012", message, 25),
  ]) {
    expect(result).toHaveProperty("limitation");
    expect(result).not.toHaveProperty("value");
  }
});
