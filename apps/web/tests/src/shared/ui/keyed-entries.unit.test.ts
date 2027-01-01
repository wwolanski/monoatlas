import { expect, it } from "vitest";

import { keyedEntries } from "@web/shared/ui/keyed-entries.js";

it("keeps duplicate report entries distinct when an unrelated entry moves", () => {
  const values = ["one", "one", "one#1", "two"];
  const keys = keyedEntries(values).map(({ key }) => key);
  expect(new Set(keys).size).toBe(values.length);
  expect(keyedEntries(["two", "one", "one", "one#1"]).map(({ key }) => key))
    .toEqual([keys[3], keys[0], keys[1], keys[2]]);
});

it("retains a suite's identity when its report changes", () => {
  const suite = { id: "web", status: "running" };
  const [before] = keyedEntries([suite], (entry) => entry.id);
  const [after] = keyedEntries([{ ...suite, status: "passed" }], (entry) => entry.id);
  expect(after.key).toBe(before.key);
  expect(after.item.status).toBe("passed");
});
