import { describe, expect, it } from "vitest";

import { initialState, transition } from "@explorer/features/explorer/ui/state/store/store.js";

describe("Learn navigation", () => {
  it("keeps a search while typing and clears it on leaving the dialog", () => {
    const current = transition(initialState(), { overlay: "search", query: "api" });
    expect(transition(current, { query: "api/cache" }).query).toBe("api/cache");
    expect(transition(current, { overlay: null }).query).toBe("");
  });
});
