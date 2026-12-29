import { useMemo, useState, type ReactElement } from "react";

import { Entity } from "@web/shared/ui/components/entity.js";

import type { ClientSeedEdit, RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { repositoryClientDocument } from "@web/features/seed-design/application/use-cases/repository-workspace.js";
import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationSeedPresetPicker } from "@web/features/seed-design/ui/components/configuration/configuration-seed-preset-picker.js";
import { ConfigurationSeed, ConfigurationStarters } from "@web/features/seed-design/ui/components/configuration/configuration-starters.js";
import { seedFileScope } from "@web/features/seed-design/ui/model/seed-file-scope.js";

import type { RepositoryModelConfig, RepositorySeedProject, SeedProject } from "@monoatlas/analyzer/architecture";

interface RepositorySeedProps {
  config: RepositoryModelConfig;
  activeClient: SeedProject | null;
  seedProject: RepositorySeedProject | null;
  seedError: string | null;
  activeApplicationId: string | null;
  activeFeatureName: string;
  onEdit: RepositoryEditorActions["editClientSeed"];
  onLoadSystem: () => void;
}

export function RepositorySeed({ config, activeClient, seedProject, seedError, activeApplicationId, activeFeatureName, onEdit, onLoadSystem }: RepositorySeedProps): ReactElement {
  const clientApplications = Object.entries(config.applications).filter(([, application]) => application.profile.id === "react-client");
  const [selectedApplicationId, setSelectedApplicationId] = useState("");
  const [selectedFeature, setSelectedFeature] = useState("");
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const preferredId = selectedApplicationId || activeApplicationId;
  const applicationId = clientApplications.find(([id]) => id === preferredId)?.[0] ?? clientApplications[0]?.[0];
  const application = applicationId ? config.applications[applicationId] : undefined;
  const preferredFeature = selectedFeature || (applicationId === activeApplicationId ? activeFeatureName : "");
  const featureName = application?.units.includes(preferredFeature) ? preferredFeature : application?.units[0] ?? "";
  const { project, error: projectionError } = useMemo(() => {
    if (config.system || !applicationId) return { project: null, error: null };
    if (applicationId === activeApplicationId) return { project: activeClient, error: null };
    try {
      const document = repositoryClientDocument(config, applicationId);
      return { project: document && projectSeedDesign(document).project, error: null };
    } catch (failure) {
      return { project: null, error: failure instanceof Error ? failure.message : String(failure) };
    }
  }, [config, applicationId, activeApplicationId, activeClient]);
  const reference = project?.references.find((candidate) => candidate.nodes.some((node) => node.role === "feature" && node.owner === featureName));
  const workspaceSeedCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const { scopeForPath } = seedFileScope(config);
    let total = 0;
    for (const { path, kind } of seedProject?.entries ?? []) {
      if (kind !== "file") continue;
      const root = scopeForPath(path);
      counts.set(root, (counts.get(root) ?? 0) + 1);
      total++;
    }
    const row = (id: string, workspaceId: string, kind: string, icon: string) => ({
      id, kind, icon, workspaceId, root: config.workspaces[workspaceId].root, count: counts.get(config.workspaces[workspaceId].root) ?? 0,
    });
    const rows = [
      ...Object.entries(config.applications).map(([id, app]) => row(id, app.workspaceId, app.profile.id === "react-client" ? "React client" : "Node server", app.profile.id)),
      ...Object.entries(config.packages).map(([id, pkg]) => row(id, pkg.workspaceId, `Package · ${pkg.policy.layout}${pkg.contract ? " · " + pkg.contract.kind : ""}`, "package")),
    ];
    return { rows, total, rootFiles: counts.get("@root") ?? 0 };
  }, [config, seedProject]);

  const edit = (command: ClientSeedEdit): void => {
    if (!applicationId) return;
    const error = onEdit(applicationId, command);
    setFeedback(error ? { message: error, error: true } : command.type === "seed-preset"
      ? { message: `Applied ${command.id} to ${applicationId}.`, error: false } : null);
  };

  return <>
    <section className={layoutStyles["configuration-section"]}>
      <h3 className={layoutStyles["configuration-section-label"]}>Repository seed</h3>
      <p className={layoutStyles["configuration-field-hint"]}>{seedError ? "Repository seed cannot be generated from the current design." : seedProject ? `Repository seed is ready with ${workspaceSeedCounts.total} files. Preview the seed to inspect their contents.` : "Repository seed is not available until the design is valid."}</p>
      {seedError && <p role="alert" className={layoutStyles["configuration-field-error"]}>{seedError}</p>}
      {projectionError && <p role="alert" className={layoutStyles["configuration-field-error"]}>{projectionError}</p>}
      {feedback && <p role={feedback.error ? "alert" : "status"} className={layoutStyles[feedback.error ? "configuration-field-error" : "configuration-field-hint"]}>{feedback.message}</p>}
      {seedProject && <ul aria-label="Included workspaces" className={layoutStyles["seed-workspace-list"]}>
        {workspaceSeedCounts.rows.map((workspace) => <li key={workspace.workspaceId}><Entity kind={workspace.icon} size={27} />
          <span><strong>{workspace.id}</strong><small>{workspace.kind} · {workspace.root}</small></span><span>{workspace.count} files</span></li>)}
        {workspaceSeedCounts.rootFiles > 0 && <li><Entity kind="repository" size={27} />
          <span>Repository files</span><span>{workspaceSeedCounts.rootFiles} files</span></li>}
      </ul>}
      {config.system && <p className={layoutStyles["configuration-field-hint"]}>This repository uses a full-system design.</p>}
      <button type="button" className={layoutStyles["seed-preset-apply"]} onClick={() => { setFeedback(null); onLoadSystem(); }}>Replace design with POS/WMS full-system example</button>
    </section>
    {!config.system && clientApplications.length > 0 && <>
      <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["repository-seed-fields"]}`}>
        <h3 className={layoutStyles["configuration-section-label"]}>React application seed</h3>
        <label className={layoutStyles["configuration-field"]}>
        <span className={layoutStyles["configuration-field-label"]}>React application</span>
        <select aria-label="Seed target application" value={applicationId ?? ""} onChange={(event) => {
          setSelectedApplicationId(event.target.value);
          setSelectedFeature("");
          setFeedback(null);
        }}>
          {clientApplications.map(([id]) => <option key={id} value={id}>{id} · {config.workspaces[config.applications[id].workspaceId].root}</option>)}
        </select>
        </label>
        {application && <label className={layoutStyles["configuration-field"]}>
        <span className={layoutStyles["configuration-field-label"]}>Feature</span>
        <select aria-label="Seed target feature" value={featureName} onChange={(event) => setSelectedFeature(event.target.value)}>
          {application.units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
        </select>
        </label>}
      </section>
      {project && reference ? <>
        <ConfigurationSeedPresetPicker applySeedPreset={(id) => edit({ type: "seed-preset", id })} />
        <ConfigurationStarters reference={reference} selection={project.design.selection} toggleExcluded={(nodeId, owner, excluded) => edit({ type: "exclude", nodeId, owner, excluded })} setStartersIncluded={(included) => edit({ type: "starters", included })} setFeatureStorageIncluded={(owner, included) => edit({ type: "storage", owner, included })} />
        <ConfigurationSeed reference={reference} featureName={featureName} selection={project.design.selection} toggleExample={(id, owner, included) => edit({ type: "example", id, owner, included })} />
      </> : <section className={layoutStyles["configuration-section"]}>
      <h3 className={layoutStyles["configuration-section-label"]}>Seed choices</h3>
      <p className={layoutStyles["configuration-field-hint"]}>Open this application’s Project page to inspect its declared configuration.</p>
      </section>}
    </>}
  </>;
}
