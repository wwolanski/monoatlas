import { createRepositoryDesign, createRepositorySeedProject, editRepositoryArchitectureChoice, resolveConfigurationChoices } from "@monoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { createWorkspaceDraft, parseWorkspaceDraft, readWorkspaceDraft, saveWorkspaceDraft } from "@web/features/seed-design/application/use-cases/workspace-draft.js";
import { addRepositoryPackage, exportRepositoryJson } from "@web/features/seed-design/domain/repository-draft.js";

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

describe("v4 architecture choice persistence", () => {
  it("E03 saves a local choice and restores inheritance after reopening", () => {
    const store = createSeedDesignStore();
    const { repository } = store.getState();
    const app = repository.reference.applications[0];
    const unit = app.units[0];
    const target = { owner: { kind: "application" as const, id: app.id }, scope: "feature" as const, unit: unit.id };
    const request = { target, choice: "decisions" as const, id: "ui-local-state" };
    const previous = resolveConfigurationChoices(repository.authoredConfig, {
      owner: target.owner, unit: { kind: "feature", id: unit.id },
    }).choices.find(({ id }) => id === request.id)!;
    expect(store.getState().repositoryActions.editArchitectureChoice({ ...request, action: "set", value: previous.value })).toBeNull();
    const draft = createWorkspaceDraft(store.getState(), "v4");
    expect(draft.repository.config.architectureVersion).toBe(4);
    const restored = parseWorkspaceDraft(JSON.stringify(draft))!;
    const resumed = createSeedDesignStore(restored.document, restored.repository);
    const query = { owner: target.owner, unit: { kind: "feature" as const, id: unit.id } };
    expect(resolveConfigurationChoices(resumed.getState().repository.authoredConfig, query).choices).toContainEqual(
      expect.objectContaining({ id: request.id, value: previous.value, source: expect.objectContaining({ level: "unit", file: null }) }),
    );
    expect(resumed.getState().repositoryActions.editArchitectureChoice({ ...request, action: "inherit" })).toBeNull();
    const authored = resumed.getState().repository.authoredConfig!;
    const exported: unknown = JSON.parse(exportRepositoryJson(authored));
    if (typeof exported !== "object" || exported === null || !("config" in exported)) throw new TypeError("Expected the exported repository design.");
    expect(exported).toMatchObject({ apiVersion: "monoatlas.repository-design/v3", config: authored });
    expect(resolveConfigurationChoices(exported.config, query).choices).toContainEqual(
      expect.objectContaining({ id: request.id, value: previous.value, source: expect.objectContaining({ level: previous.source!.level }) }),
    );
  });

  it("E04 carries a shared template preview through export and seed", () => {
    const store = createSeedDesignStore();
    const current = store.getState().repository;
    const owner = current.reference.applications[0];
    const id = "ui-local-state";
    const template = { profile: "react-client" as const, scope: "template" as const };
    const draft = editRepositoryArchitectureChoice(current.authoredConfig!, {
      target: template, id, action: "set", choice: "decisions", value: "components-and-hooks",
    });
    const envelope = createRepositoryDesign(draft.config);
    const seed = createRepositorySeedProject(envelope);
    const unit = owner.units[0];
    const value = resolveConfigurationChoices(seed.authoredConfig, {
      owner: { kind: "application", id: owner.id }, unit: { kind: "feature", id: unit.id },
    }).choices.find((choice) => choice.id === id);
    expect(seed.design).toEqual(envelope);
    expect(value).toMatchObject({ value: "components-and-hooks", source: { level: "profile", file: null } });
    expect(draft.changed.some((recipient) => recipient.unit === unit.id && recipient.after?.value === value?.value)).toBe(true);
  });
});
