import { expect, it } from "vitest";
import { localTestWorkers } from "../../scripts/test-resources.mjs";

const GiB = 1024 ** 3;

it.each([
  [20, 19, 8],
  [4, 24, 3],
  [20, 8, 3],
  [1, 0.5, 1],
])("budgets workers for %i processors and %f GiB available", (processors, memory, expected) => {
  expect(localTestWorkers({ processors, availableBytes: memory * GiB, limit: "12" })).toBe(expected);
});

it("allows a smaller local limit without bypassing the memory budget", () => {
  const host = { processors: 20, availableBytes: 12 * GiB };
  expect(localTestWorkers({ ...host, limit: "2" })).toBe(2);
  expect(localTestWorkers({ ...host, limit: "10" })).toBe(5);
  expect(() => localTestWorkers({ ...host, limit: "0" })).toThrow("positive integer");
});
