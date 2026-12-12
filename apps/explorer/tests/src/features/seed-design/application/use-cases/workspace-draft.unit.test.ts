import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { createWorkspaceDraft, parseWorkspaceDraft, readWorkspaceDraft, saveWorkspaceDraft } from "@explorer/features/seed-design/application/use-cases/workspace-draft.js";
import { addRepositoryPackage } from "@explorer/features/seed-design/domain/repository-draft.js";

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => { entries.delete(key); },
    setItem: (key, value) => { entries.set(key, String(value)); },
  };
}

describe("workspace draft persistence", () => {
  it("round-trips edits across React and package owners, including invalid JSON drafts", () => {
    const store = createSeedDesignStore();
    store.getState().actions.addFeature("billing");
    store.getState().repositoryActions.edit((config) => addRepositoryPackage(config, "shared", "pure"));
    store.getState().repositoryActions.selectPath("packages/shared");
    store.getState().repositoryActions.replaceText("{ invalid");

    const draft = createWorkspaceDraft(store.getState(), "tab-a");
    const restored = parseWorkspaceDraft(JSON.stringify(draft));
    expect(restored).not.toBeNull();

    const resumed = createSeedDesignStore(restored!.document, restored!.repository).getState();
    expect(resumed.document.featureNames).toContain("billing");
    expect(resumed.repository.config.packages.shared?.contract?.kind).toBe("pure");
    expect(resumed.repository.selectedPath).toBe("packages/shared");
    expect(resumed.repository.text).toBe("{ invalid");
    expect(resumed.repository.error).toMatch(/JSON|position|property/i);
  });

  it("keeps corrupted browser data intact until the caller explicitly removes it", () => {
    const storage = memoryStorage();
    storage.setItem("monoatlas.explorer.structure.draft.v1", "{broken");
    const read = readWorkspaceDraft(storage);

    expect(read.issue).toBe("invalid");
    expect(read.source).toBe("{broken");
    expect(storage.getItem("monoatlas.explorer.structure.draft.v1")).toBe("{broken");
  });

  it("rejects a project backup whose client document cannot open in the editor", () => {
    const draft = createWorkspaceDraft(createSeedDesignStore().getState(), "tab-a");
    const broken = { ...draft, document: { ...draft.document, configuration: { options: {}, featureConfigurations: {} } } };
    expect(parseWorkspaceDraft(JSON.stringify(broken))).toBeNull();
  });

  it("reports browser quota failures to its caller", () => {
    const storage = memoryStorage();
    storage.setItem = () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); };
    const draft = createWorkspaceDraft(createSeedDesignStore().getState(), "tab-a");

    expect(() => saveWorkspaceDraft(storage, draft)).toThrow("Quota exceeded");
  });
});
