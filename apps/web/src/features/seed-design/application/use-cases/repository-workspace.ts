import { architectureDecisionCatalog, authorRepositoryConfiguration, createRepositoryDesign, createRepositorySeedProject, createSeedDesign, getRepositoryModelReference, inspectRepositoryModelReference, projectOwnerArchitecture, readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";

import type { RepositoryEditorState } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { applicationTestingOwnerId, updateGeneratedClientTests, updateRepositoryTestingOwner } from "@web/features/seed-design/domain/repository-testing-system.js";
import type { SeedDocument, SeedProjection } from "@web/features/seed-design/domain/seed-document.types.js";
import { relocateWorkspace } from "@web/features/seed-design/domain/workspace-location.js";

import type { ArchitectureInput, AuthoredRepositoryConfigV4, ClientTestingOptions, RepositoryModelConfig, SeedProject } from "@monoatlas/analyzer/architecture";

export function seedProjectConfig(project: SeedProject): RepositoryModelConfig {
  if (!project.config) throw new Error("The seed has no repository configuration.");
  return readRepositoryConfiguration(project.config);
}

/** The rich React editor is a projection of one owner, never another repository document. */
export function repositoryClientDocument(config: RepositoryModelConfig, applicationId: string | null, activeFeature?: string): SeedDocument | null {
  const app = applicationId ? config.applications[applicationId] : null;
  if (!applicationId || !app || app.profile.id !== "react-client" || !app.units.length || app.architecture?.profile !== "feature-layered") return null;
  try {
    const architecture: ArchitectureInput = {
      blueprint: app.architecture.blueprint, layers: app.architecture.layers, extensions: app.architecture.extensions,
      decisions: Object.fromEntries(Object.entries(app.architecture.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
      features: Object.fromEntries(Object.entries(app.architecture.features).map(([id, feature]) => [id, {
        presets: feature.presets, extensions: feature.extensions,
        decisions: Object.fromEntries(Object.entries(feature.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
      }])),
    };
    const design = createSeedDesign({
      architecture,
      applications: { [applicationId]: { kind: "react-client", root: config.workspaces[app.workspaceId].root, testing: app.testing as ClientTestingOptions | null } },
      featureNames: [...app.units],
      selection: app.scaffolding?.selection as SeedDocument["selection"] | undefined,
      paths: { packages: null },
    });
    const projected = projectOwnerArchitecture("react-client", design.architecture).architecture;
    const featureNames = Object.keys(design.architecture.features);
    const baseline = architectureDecisionCatalog.blueprints["feature-layered"];
    return {
      featureNames, activeFeatureName: activeFeature && app.units.includes(activeFeature) ? activeFeature : featureNames[0],
      configuration: {
        options: {
          decisions: { ...baseline.decisions, ...Object.fromEntries(Object.entries(projected.decisions).filter((entry): entry is [string, string] => entry[1] !== null)) },
          extensions: { ...baseline.extensions, ...projected.extensions } },
        featureConfigurations: Object.fromEntries(Object.entries(projected.features).map(([id, feature]) => [id, {
          presets: { ...feature.presets },
          decisions: Object.fromEntries(Object.entries(feature.decisions ?? {}).filter((entry): entry is [string, string] => entry[1] !== null)),
          ...(feature.extensions ? { extensions: { ...feature.extensions } } : {}),
        }])),
      },
      applications: structuredClone(design.applications), paths: { packages: null },
      selection: { starters: design.selection.starters !== false, ...(design.selection.storage?.length ? { storage: design.selection.storage.map((item) => ({ ...item })) } : {}), excluded: design.selection.excluded.map((item) => ({ ...item })), examples: design.selection.examples.map((item) => ({ ...item })) }, selectionNotice: null,
      layers: { ...projected.layers },
    };
  } catch {
    // Valid declarations with no supported React renderer remain editable through their owner contract.
    return null;
  }
}

export function repositoryEditor(config: RepositoryModelConfig, selectedPath: string, baseline = config,
  authoredConfig?: AuthoredRepositoryConfigV4): RepositoryEditorState {
  const reference = getRepositoryModelReference(config, { ownerConfigurationVersion: authoredConfig ? 4 : 3, authoredConfiguration: authoredConfig });
  const location = inspectRepositoryModelReference(reference, selectedPath);
  let seedProject: RepositoryEditorState["seedProject"] = null;
  let seedError: string | null = null;
  try { seedProject = createRepositorySeedProject(createRepositoryDesign(authoredConfig ?? config)); }
  catch (error) { seedError = error instanceof Error ? error.message : String(error); }
  return { config, authoredConfig, reference, inspection: location, baseline, text: JSON.stringify(authoredConfig ?? authorRepositoryConfiguration(config), null, 2), error: null, notice: null,
    selectedPath, activeApplicationId: location.applicationId, clientEditable: repositoryClientDocument(config, location.applicationId) !== null,
    seedProject, seedError };
}

/** Commit only the selected application's authored choices, preserving every other owner and contract. */
export function commitClientDocument(config: RepositoryModelConfig, applicationId: string, projection: SeedProjection, baseline: RepositoryModelConfig): RepositoryModelConfig {
  const app = config.applications[applicationId];
  const [[nextId, client]] = Object.entries(projection.design.applications);
  if (nextId !== applicationId && Object.hasOwn(config.applications, nextId)) throw new Error(`Application ${nextId} already exists. Choose a unique identity.`);
  const generated = seedProjectConfig(projection.project);
  const rendered = generated.applications[nextId];
  const previousRoot = config.workspaces[app.workspaceId].root;
  const applications = { ...config.applications };
  delete applications[applicationId];
  const selection = projection.design.selection;
  const original = Object.entries(baseline.applications).find(([, declaration]) => declaration.workspaceId === app.workspaceId);
  const usesDefaultSelection = selection.starters && !(selection.storage?.length) && !selection.excluded.length && !selection.examples.length;
  applications[nextId] = { ...app, units: rendered.units, architecture: rendered.architecture, testing: rendered.testing,
    scaffolding: (original?.[1] ?? app).scaffolding === null && usesDefaultSelection ? null : { ...app.scaffolding, ...rendered.scaffolding } };
  const next: RepositoryModelConfig = { ...relocateWorkspace(config, app.workspaceId, client.root), applications,
    ...(!config.system && generated.externalPackages ? { externalPackages: { ...config.externalPackages, ...generated.externalPackages } } : {}),
  };
  const rebased = updateRepositoryTestingOwner(next, {
    previousOwner: applicationTestingOwnerId(applicationId), owner: applicationTestingOwnerId(nextId),
    previousRoot, root: client.root,
  });
  return Boolean(app.testing) === Boolean(rendered.testing) && app.testing?.environment === rendered.testing?.environment
    ? rebased : updateGeneratedClientTests(rebased, generated, nextId, original?.[0]);
}
