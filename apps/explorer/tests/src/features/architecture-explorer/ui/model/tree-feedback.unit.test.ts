import { describe, expect, it } from "vitest";

import {
  createTreeFeedback,
  finishTreeFeedback,
  updateTreeFeedback,
} from "@explorer/features/architecture-explorer/ui/model/tree-feedback.js";
import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

function node(path: string): ArchitectureReferenceNode {
  return {
    nodeId: path,
    owner: "repository",
    contentKind: "structural",
    path,
    kind: "directory",
    role: "feature-module",
    description: `${path} responsibility`,
    rules: [],
    coverage: "enforced",
    required: true,
    open: false,
  };
}

const root = node("src");
const first = node("src/first");
const second = node("src/second");
const third = node("src/third");
const initial = [root, first, second, third];

describe("tree feedback", () => {
  it("starts without flashes and marks visible additions and removals while retaining removed row order", () => {
    const created = createTreeFeedback(initial);
    expect(created.flashes.size).toBe(0);

    const unchanged = updateTreeFeedback(created, [...initial], new Set(), "");
    expect(unchanged.flashes.size).toBe(0);

    const withAddition = updateTreeFeedback(unchanged, [...initial, node("src/fourth")], new Set(), "");
    expect(withAddition.flashes.get("src/fourth")).toEqual({ kind: "added", revision: 2 });

    const afterRemoval = updateTreeFeedback(withAddition, [root, first, third, node("src/fourth")], new Set(), "");
    expect(afterRemoval.flashes.get("src/second")).toEqual({ kind: "removed", revision: 3 });
    expect(afterRemoval.removed.has("src/second")).toBe(true);
    expect(afterRemoval.entries.map(({ path }) => path)).toEqual([
      "src",
      "src/first",
      "src/second",
      "src/third",
      "src/fourth",
    ]);

    const finished = finishTreeFeedback(afterRemoval, afterRemoval.revision);
    expect(finished.entries.map(({ path }) => path)).toEqual([
      "src",
      "src/first",
      "src/third",
      "src/fourth",
    ]);
  });

  it("highlights the nearest visible collapsed ancestor and keeps hidden additions unread until removal", () => {
    const featureRoot = node("src/features");
    const orders = node("src/features/orders");
    const existing = node("src/features/orders/domain");
    const source = [root, featureRoot, orders, existing];
    const collapsed = new Set([featureRoot.path]);
    const state = createTreeFeedback(source);

    const addedPath = "src/features/orders/domain/new.ts";
    const added = updateTreeFeedback(state, [...source, node(addedPath)], collapsed, "");
    expect(added.flashes.get(featureRoot.path)).toEqual({ kind: "added", revision: 1 });
    expect(added.flashes.has(orders.path)).toBe(false);
    expect(added.unread.has(addedPath)).toBe(true);

    const unchanged = updateTreeFeedback(added, [...source, node(addedPath)], collapsed, "");
    expect(unchanged.unread.has(addedPath)).toBe(true);

    const removed = updateTreeFeedback(unchanged, source, collapsed, "");
    expect(removed.flashes.get(featureRoot.path)).toEqual({ kind: "removed", revision: 3 });
    expect(removed.unread.has(addedPath)).toBe(false);
    expect(removed.removed.has(addedPath)).toBe(false);
  });

  it("keeps a newer re-add flash when an older removal revision finishes", () => {
    const state = createTreeFeedback([root, first]);
    const removed = updateTreeFeedback(state, [root], new Set(), "");
    const readded = updateTreeFeedback(removed, [root, first], new Set(), "");

    expect(removed.flashes.get(first.path)).toEqual({ kind: "removed", revision: 1 });
    expect(readded.flashes.get(first.path)).toEqual({ kind: "added", revision: 2 });
    expect(readded.removed.has(first.path)).toBe(false);

    const finishedOldRevision = finishTreeFeedback(readded, removed.revision);
    expect(finishedOldRevision.flashes.get(first.path)).toEqual({ kind: "added", revision: 2 });
    expect(finishedOldRevision.entries.map(({ path }) => path)).toEqual([root.path, first.path]);
  });

  it("does not create flashes when an unrelated source update leaves paths unchanged", () => {
    const state = createTreeFeedback(initial);
    const updatedDescription = initial.map((entry) =>
      entry.path === second.path ? { ...entry, description: "Updated explanation" } : entry,
    );

    const updated = updateTreeFeedback(state, updatedDescription, new Set(), "");

    expect(updated.flashes.size).toBe(0);
    expect(updated.removed.size).toBe(0);
    expect(updated.unread.size).toBe(0);
  });

  it("retains only previously visible rows when removal prunes collapsed paths", () => {
    const store = node(`${first.path}/store`);
    const file = { ...node(`${store.path}/store.ts`), kind: "file" as const };
    const state = createTreeFeedback([root, first, store, file, second]);
    const removed = updateTreeFeedback(state, [root, second], new Set(), "", {
      collapsed: new Set([first.path]), search: "",
    });

    expect(removed.entries.map(({ path }) => path)).toEqual([root.path, first.path, second.path]);
    expect([...removed.removed]).toEqual([first.path]);
    expect(finishTreeFeedback(removed, removed.revision).entries).toEqual([root, second]);
  });
});
