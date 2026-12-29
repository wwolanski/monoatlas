import { editRepositoryArchitectureChoice, inspectRepositoryModelReference, readRepositoryConfiguration, updateArchitectureDefaultsConfiguration } from "@monoatlas/analyzer/architecture";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { RepositoryEditorActions, SeedDesignActions, SeedDesignState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { editSeedDesign } from "@web/features/seed-design/application/use-cases/edit-seed-design.js";
import { createSeedDocument, projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { commitClientDocument, repositoryClientDocument, repositoryEditor, seedProjectConfig } from "@web/features/seed-design/application/use-cases/repository-workspace.js";
import type { RestoredRepositoryDraft } from "@web/features/seed-design/application/use-cases/repository-workspace.types.js";
import { projectRepositoryDraft } from "@web/features/seed-design/domain/repository-draft.js";
import type { SeedDocument, SeedEdit } from "@web/features/seed-design/domain/seed-document.types.js";

import type { AuthoredRepositoryConfigV4, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

function nearestLocation(selected: string, before: SeedDesignState["repository"]["seedProject"], after: SeedDesignState["repository"]["seedProject"]): string {
  if (!after || !before?.entries.some((entry) => entry.path === selected)) return selected;
  const paths = new Set(after.entries.map((entry) => entry.path));
  let path = selected;
  while (path && !paths.has(path)) path = path.substring(0, path.lastIndexOf("/"));
  return path || ".";
}

/** A mounted editor owns one store; neither React nor a process-wide singleton owns the document. */
export function createSeedDesignStore(initialDocument?: SeedDocument, restoredRepository?: RestoredRepositoryDraft): StoreApi<SeedDesignState> {
  return createStore<SeedDesignState>()((commit, get) => {
    // Navigation and transient text errors must never consume an undo step.
    const set = (patch: Partial<SeedDesignState> | ((state: SeedDesignState) => Partial<SeedDesignState>)): void => commit((current) => {
      const next = typeof patch === "function" ? patch(current) : patch;
      if (!next.repository || next.repository.config === current.repository.config) return next;
      const { document, projection, repository, lastChange } = current;
      const previous = { document, projection, repository, lastChange };
      return { ...next, history: [...current.history.slice(-29), previous] };
    });
    const undo = (): void => commit((state) => {
      const previous = state.history.at(-1);
      if (!previous) return state;
      const { repository } = previous;
      const path = nearestLocation(state.repository.selectedPath, state.repository.seedProject, repository.seedProject);
      const inspection = inspectRepositoryModelReference(repository.reference, path);
      const keepPath = path !== "." && inspection.applicationId === repository.activeApplicationId &&
        inspection.unitId === repository.inspection.unitId;
      return { ...previous, history: state.history.slice(0, -1),
        repository: keepPath ? { ...repository, selectedPath: path, inspection } : repository };
    });
    const document = initialDocument ?? createSeedDocument();
    const initialProjection = projectSeedDesign(document);
    const seedConfig = seedProjectConfig(initialProjection.project);
    const initialConfig = restoredRepository?.config ?? seedConfig;
    const initialPath = restoredRepository?.selectedPath ?? initialProjection.project.entries.find((entry) => entry.role === "feature" && entry.owner === document.activeFeatureName)?.path ?? Object.values(initialConfig.workspaces)[0]?.root ?? ".";
    const initialRepository = repositoryEditor(initialConfig, initialPath, restoredRepository?.baseline ?? initialConfig,
      restoredRepository ? restoredRepository.authoredConfig : initialProjection.project.authoredConfig);
    if (restoredRepository) {
      initialRepository.text = restoredRepository.text;
      initialRepository.error = restoredRepository.error;
      initialRepository.notice = restoredRepository.notice;
    }
    const rebaseDeclaration = (config: RepositoryModelConfig) => {
      const previous = get().repository;
      return previous.authoredConfig ? updateArchitectureDefaultsConfiguration(previous.authoredConfig, config, previous.config) : undefined;
    };
    const applyRepository = (config: RepositoryModelConfig, selectedPath: string, baseline = get().repository.baseline,
      declaration: AuthoredRepositoryConfigV4 | null = rebaseDeclaration(config) ?? null) => {
      const repository = repositoryEditor(config, selectedPath, baseline, declaration ?? undefined);
      const document = repositoryClientDocument(config, repository.activeApplicationId, repository.inspection.unitId ?? (repository.activeApplicationId === get().repository.activeApplicationId ? get().document.activeFeatureName : undefined));
      return { repository, lastChange: null, ...(document ? { document, projection: projectSeedDesign(document) } : {}) };
    };
    const edit = (command: SeedEdit): void => set((state) => {
      if (command.type === "reset") {
        const applicationId = state.repository.activeApplicationId;
        if (!applicationId) return state;
        const app = state.repository.config.applications[applicationId];
        const original = Object.entries(state.repository.baseline.applications).find(([, owner]) => owner.workspaceId === app.workspaceId);
        const initialApp = Object.values(initialConfig.applications)[0];
        const restored = original ? repositoryClientDocument(state.repository.baseline, original[0]) : null;
        const document = original && state.repository.baseline === initialConfig && app.workspaceId === initialApp.workspaceId
          ? structuredClone(initialDocument ?? createSeedDocument()) : restored ?? {
            ...createSeedDocument(), featureNames: [...app.units], activeFeatureName: app.units[0],
            applications: { [applicationId]: { kind: "react-client" as const, root: state.repository.config.workspaces[app.workspaceId].root,
              testing: state.projection.design.applications[applicationId]?.testing } },
          };
        const projection = projectSeedDesign(document);
        try {
          const config = commitClientDocument(state.repository.config, applicationId, projection, state.repository.baseline);
          return { document, projection, lastChange: null,
            repository: repositoryEditor(config, Object.values(document.applications)[0].root, state.repository.baseline, rebaseDeclaration(config)) };
        } catch (error) { return { repository: { ...state.repository, notice: error instanceof Error ? error.message : String(error) } }; }
      }
      if (!state.repository.clientEditable || state.repository.error) return state;
      const next = editSeedDesign(state.document, command);
      if (next === state.document) return state;
      const projectionChanged = next.configuration !== state.document.configuration || next.featureNames !== state.document.featureNames ||
        next.selection !== state.document.selection || next.applications !== state.document.applications || next.paths !== state.document.paths;
      let projection = projectionChanged ? projectSeedDesign(next, state.projection) : state.projection;
      let repository = state.repository;
      if (projectionChanged && !projection.error && repository.activeApplicationId) {
        try {
          const config = commitClientDocument(repository.config, repository.activeApplicationId, projection, repository.baseline);
          const previousRoot = repository.config.workspaces[repository.config.applications[repository.activeApplicationId].workspaceId].root;
          const [[, client]] = Object.entries(projection.design.applications);
          const selectedPath = repository.selectedPath === previousRoot ? client.root : repository.selectedPath.startsWith(`${previousRoot}/`) ? client.root + repository.selectedPath.slice(previousRoot.length) : client.root;
          repository = repositoryEditor(config, selectedPath, repository.baseline, rebaseDeclaration(config));
          const path = nearestLocation(selectedPath, state.repository.seedProject, repository.seedProject);
          if (path !== selectedPath) repository = { ...repository, selectedPath: path, inspection: inspectRepositoryModelReference(repository.reference, path) };
        } catch (error) {
          projection = { ...state.projection, error: error instanceof Error ? error.message : String(error) };
        }
      }
      if (!projection.error && next.activeFeatureName !== state.document.activeFeatureName && repository.activeApplicationId) {
        const application = repository.reference.applications.find((app) => app.id === repository.activeApplicationId);
        const unit = application?.units.find((unit) => unit.id === next.activeFeatureName);
        if (unit) repository = { ...repository, selectedPath: unit.path, inspection: inspectRepositoryModelReference(repository.reference, unit.path) };
      }
      return { document: next, projection, repository,
        lastChange: projectionChanged ? { command, owner: state.document.activeFeatureName, before: state.projection, after: projection } : state.lastChange };
    });
    const actions: SeedDesignActions = {
      setActiveFeatureName: (name) => edit({ type: "select-feature", name }),
      addFeature: (name) => edit({ type: "add-feature", name }),
      removeFeature: (name) => edit({ type: "remove-feature", name }),
      renameFeature: (oldName, name) => edit({ type: "rename-feature", oldName, name }),
      updateDecision: (id, value) => edit({ type: "decision", id, value }),
      updateExtension: (id, enabled, owner) => edit({ type: "extension", id, enabled, ...(owner === undefined ? {} : { owner }) }),
      updatePreset: (module, preset, version = 1) => edit({ type: "preset", module, preset, version }),
      applySeedPreset: (id) => edit({ type: "seed-preset", id }),
      toggleExcluded: (nodeId, owner, excluded) => edit({ type: "exclude", nodeId, owner, excluded }),
      toggleExample: (id, owner, included) => edit({ type: "example", id, owner, included }),
      setStartersIncluded: (included) => edit({ type: "starters", included }),
      setFeatureStorageIncluded: (owner, included) => edit({ type: "storage", owner, included }),
      setRootEnabled: (root, enabled) => edit({ type: "root", root, enabled }),
      setApplicationIdentity: (id) => edit({ type: "application-identity", id }),
      setApplicationRoot: (root) => edit({ type: "application-root", root }),
      setClientTesting: (key, value) => edit({ type: "client-testing", key, value }),
      setClientTestingEnabled: (enabled) => edit({ type: "client-testing-enabled", enabled }),
      clearSelectionNotice: () => edit({ type: "dismiss-notice" }),
      reset: () => edit({ type: "reset" }),
    };
    const repositoryActions: RepositoryEditorActions = {
      editArchitectureChoice(request) {
        const { repository } = get();
        if (repository.error) return repository.error;
        if (!repository.authoredConfig) return "Architecture inheritance requires configuration v4.";
        try {
          const edited = editRepositoryArchitectureChoice(repository.authoredConfig, request);
          set(applyRepository(readRepositoryConfiguration(edited.config), repository.selectedPath, repository.baseline, edited.config));
          return null;
        } catch (error) { return error instanceof Error ? error.message : String(error); }
      },
      editClientSeed: (applicationId, command) => {
        const { repository, projection } = get();
        if (repository.error || (repository.clientEditable && projection.error)) return repository.error ?? projection.error;
        try {
          if (repository.activeApplicationId === applicationId && repository.clientEditable) {
            edit(command);
            return get().projection.error;
          }
          const target = repositoryClientDocument(repository.config, applicationId);
          if (!target) return "This application has no editable React seed.";
          const next = projectSeedDesign(editSeedDesign(target, command));
          const config = commitClientDocument(repository.config, applicationId, next, repository.baseline);
          set({ repository: repositoryEditor(config, repository.selectedPath, repository.baseline, rebaseDeclaration(config)) });
          return null;
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
      selectPath: (path) => set((state) => {
        const inspection = inspectRepositoryModelReference(state.repository.reference, path);
        if (inspection.applicationId === state.repository.activeApplicationId) {
          return { repository: { ...state.repository, selectedPath: path, inspection },
            ...(inspection.unitId && state.repository.clientEditable && !state.projection.error
              ? { document: { ...state.document, activeFeatureName: inspection.unitId } } : {}) };
        }
        if (state.repository.clientEditable && state.projection.error) return state;
        const document = repositoryClientDocument(state.repository.config, inspection.applicationId, inspection.unitId ?? undefined);
        return { repository: { ...state.repository, selectedPath: path, inspection, activeApplicationId: inspection.applicationId, clientEditable: Boolean(document) },
          lastChange: null, ...(document ? { document, projection: projectSeedDesign(document) } : {}) };
      }),
      edit: (update, targetPath) => {
        const state = get();
        if (state.repository.error || state.projection.error && state.repository.clientEditable) return state.repository.error ?? state.projection.error;
        try {
          const config = update(state.repository.config);
          if (config === state.repository.config && targetPath === undefined) return null;
          const { selectedPath, inspection } = state.repository;
          const workspaceId = inspection.owner && "workspaceId" in inspection.owner ? inspection.owner.workspaceId : inspection.workspaceId;
          const before = workspaceId && state.repository.config.workspaces[workspaceId]?.root;
          const after = workspaceId && config.workspaces[workspaceId]?.root;
          let path = selectedPath;
          if (before && after && before !== after) {
            const relative = before === "." ? selectedPath : selectedPath.slice(before.length + 1);
            path = selectedPath === before ? after : after === "." ? relative : `${after}/${relative}`;
          }
          set(applyRepository(config, targetPath ?? path));
          return null;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          set({ repository: { ...get().repository, notice: "Change rejected: " + message } });
          return message;
        }
      },
      replaceText: (text) => {
        const state = get();
        const parsed = projectRepositoryDraft(text);
        if (parsed.config) {
          const next = applyRepository(parsed.config, state.repository.selectedPath, state.repository.baseline, parsed.authoredConfig ?? null);
          set({ ...next, repository: { ...next.repository, text } });
        } else set({ repository: { ...state.repository, text, error: parsed.error, notice: null } });
      },
      importText: (text) => {
        const parsed = projectRepositoryDraft(text);
        if (!parsed.config) { set({ repository: { ...get().repository, notice: `Import rejected: ${parsed.error}` } }); return; }
        const config = parsed.config;
        const path = Object.values(config.workspaces)[0]?.root ?? ".";
        const next = applyRepository(config, path, config, parsed.authoredConfig ?? null);
        if (next.repository) next.repository.notice = "Design imported.";
        set(next);
      },
    };
    return { history: [], undo, document, projection: initialProjection, lastChange: null, actions,
      repository: initialRepository, repositoryActions };
  });
}
