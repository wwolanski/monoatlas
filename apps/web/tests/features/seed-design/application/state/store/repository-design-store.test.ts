import { createRepositoryDesign, getRepositoryModelReference } from "@repoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { createRepositoryDesignStore } from "@web/features/seed-design/application/state/store/repository-design-store.js";
import { addRepositoryApplication, addRepositoryPackage, initialRepositoryConfig, repositoryNavigation, updateRepositoryChoice, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";

describe("repository design document", () => {
  it("keeps explicit per-application choices isolated and preserves the baseline for impact review", () => {
    const original = initialRepositoryConfig();
    const store = createRepositoryDesignStore(original);
    const edit = store.getState().actions.edit;
    edit((config) => addRepositoryApplication(config, "admin", "react-client"));
    edit((config) => addRepositoryApplication(config, "api", "node-server"));
    edit((config) => addRepositoryPackage(config, "money", "pure"));
    edit((config) => updateRepositoryUnits(config, "admin", ["billing"]));
    edit((config) => updateRepositoryUnits(config, "api", ["billing"]));
    edit((config) => updateRepositoryChoice(config, "admin", "billing", "decisions", "use-case-organization", "read-write"));
    const state = store.getState();
    expect(state.notice).toBeNull();
    expect(state.baseline).toEqual(original);
    expect(state.projection.config?.applications.client).toEqual(original.applications.client);
    expect(state.projection.config?.applications.admin.architecture).toMatchObject({ features: { billing: { decisions: { "use-case-organization": "read-write" } } } });
    expect(state.projection.config?.applications.api.architecture).toMatchObject({ modules: { billing: { portsAndAdapters: true } } });
    const reference = getRepositoryModelReference(state.projection.config);
    const entries = repositoryNavigation(reference);
    expect(entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "apps/admin/src/features/billing/ui", label: "ui" }),
      expect.objectContaining({ path: "apps/api/src/modules/billing/presentation", label: "presentation" }),
    ]));
  });

  it("rejects invalid imports and invalid edits without replacing the valid document", () => {
    const store = createRepositoryDesignStore();
    const before = store.getState().text;
    store.getState().actions.importText("{}");
    expect(store.getState().text).toBe(before);
    expect(store.getState().notice).toContain("Import rejected");
    store.getState().actions.edit((config) => addRepositoryApplication(config, "client", "node-server"));
    expect(store.getState().text).toBe(before);
    expect(store.getState().notice).toContain("already exists");
  });

  it("disables projection for invalid raw JSON and imports only a verified versioned design", () => {
    const config = initialRepositoryConfig();
    const store = createRepositoryDesignStore(config);
    store.getState().actions.replaceText("{");
    expect(store.getState().projection.config).toBeNull();
    expect(store.getState().projection.error).toBeTruthy();
    const design = createRepositoryDesign(addRepositoryApplication(config, "api", "node-server"));
    store.getState().actions.importText(JSON.stringify(design));
    expect(store.getState().baseline).toEqual(design.config);
    expect(store.getState().projection.reference?.fingerprint).toBe(design.fingerprint);
    store.getState().actions.importText(JSON.stringify({ ...design, fingerprint: "stale" }));
    expect(store.getState().projection.config).toEqual(design.config);
    expect(store.getState().notice).toContain("Import rejected");
  });
});
