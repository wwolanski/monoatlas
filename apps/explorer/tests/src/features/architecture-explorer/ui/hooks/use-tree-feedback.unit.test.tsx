import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useTreeFeedback } from "@explorer/features/architecture-explorer/ui/hooks/use-tree-feedback.js";
import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

function node(path: string): ArchitectureReferenceNode {
  return { path, nodeId: path, owner: "repository", contentKind: "structural", kind: "directory",
    role: "feature-module", description: path, rules: [], coverage: "enforced", required: true, open: false };
}

describe("tree feedback visibility", () => {
  it("remembers the visible layout before source updates remove collapsed folders", () => {
    const root = node("src");
    const folder = node("src/state");
    const store = node("src/state/store");
    const following = node("src/use-cases");
    const source = [root, folder, store, following];
    const { result, rerender, unmount } = renderHook(({ source, collapsed }) =>
      useTreeFeedback(source, "seed", collapsed, ""), { initialProps: { source, collapsed: new Set<string>() } });

    // A layout-only update must be remembered without becoming source feedback.
    rerender({ source, collapsed: new Set([folder.path]) });
    expect(result.current.flashes.size).toBe(0);
    rerender({ source: [root, following], collapsed: new Set() });
    expect(result.current.entries.map(({ path }) => path)).toEqual([root.path, folder.path, following.path]);
    expect([...result.current.removed]).toEqual([folder.path]);
    unmount();
  });
});
