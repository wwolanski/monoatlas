import { Button, IconButton, TextField, Tooltip } from "@radix-ui/themes";
import { ArrowLeft, Layers3, FolderTree, Plus, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { HelpButton } from "@web/shared/ui/components/help-button.js";

import { featureNameError } from "@web/features/seed-design/domain/feature-name.js";
import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { FeatureNameField } from "@web/features/seed-design/ui/components/configuration/feature-name-field.js";
import repositoryStyles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";
import { RepositorySystemIntegrations } from "@web/features/seed-design/ui/components/repository/repository-system-integrations.js";
import { RepositoryUnitList } from "@web/features/seed-design/ui/components/repository/repository-units-editor.js";

export function ConfigurationProject({ featureNames, featureName, setFeatureName, selectFeatureName, addFeature, removeFeature, applications, project, setApplicationIdentity, setApplicationRoot, projectionError, selectedFeaturePath, onSelectFeaturePath, repositorySystem, repositoryApplicationId, transportEditor }: ConfigurationProps): ReactElement {
  const [newFeatureName, setNewFeatureName] = useState("");
  const [showFeature, setShowFeature] = useState(false);
  const [removingFeature, setRemovingFeature] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const focusPath = useRef<string | null>(null);
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (focusDetail.current && showFeature) {
      panel.current?.querySelector<HTMLButtonElement>("[data-feature-back]")?.focus();
      focusDetail.current = false;
      return;
    }
    if (focusPath.current && !showFeature) {
      panel.current?.querySelector<HTMLButtonElement>(`[data-unit-path="${CSS.escape(focusPath.current)}"]`)?.focus();
      focusPath.current = null;
    }
  }, [showFeature, selectedFeaturePath]);
  const selectedIndex = featureNames.indexOf(featureName);
  const nameError = featureNameError(featureName, featureNames.filter((_, index) => index !== selectedIndex));
  const featureDetailOpen = showFeature || Boolean(nameError);
  const addError = newFeatureName ? featureNameError(newFeatureName, featureNames) : null;
  const applicationId = Object.keys(applications)[0] ?? "";
  const application = applications[applicationId];
  const applicationError = projectionError && (projectionError.startsWith("applications.") || projectionError.startsWith("Invalid application identity") || projectionError.includes("exactly one application")) ? projectionError : null;
  const featureUnits = project.references.flatMap((reference) => reference.nodes)
    .filter((node) => node.role === "feature" && featureNames.includes(node.owner))
    .map((node) => ({ id: node.owner, path: node.path }));
  const [previousPath, setPreviousPath] = useState(selectedFeaturePath);
  if (previousPath !== selectedFeaturePath) {
    setPreviousPath(selectedFeaturePath);
    setShowFeature(Boolean(selectedFeaturePath));
    setRemovingFeature(false);
  }
  const add = (event: FormEvent): void => {
    event.preventDefault();
    const name = newFeatureName.trim();
    if (!name || addError) return;
    addFeature(name);
    setNewFeatureName("");
  };
  const showList = (): void => {
    focusPath.current = featureUnits.find((unit) => unit.id === featureName)?.path ?? null;
    setShowFeature(false);
    setRemovingFeature(false);
    if (!projectionError && application) onSelectFeaturePath?.(application.root);
  };
  return <>
    <div className={layoutStyles.projectProfile} role="group" aria-label="Application platform">
      <span className={layoutStyles.platformIcon}><Layers3 size={20} aria-hidden="true" /></span>
      <div><strong>Feature layered</strong><small>React + Vite + TypeScript</small></div>
      <small title="Architecture catalog version">v{catalog.version}</small>
    </div>
    <section ref={panel} className={repositoryStyles.section} data-owner-kind="react-client" data-tone={workspacePresentation["react-client"].tone} aria-label="Features">
      {featureDetailOpen ? <>
        <button data-feature-back className={repositoryStyles.back} type="button" disabled={Boolean(nameError)} onClick={showList}><ArrowLeft size={14} />All features</button>
        <div className={repositoryStyles.line}>
          <h3>{featureName}</h3>
          {featureNames.length > 1 && <Tooltip content={`Remove feature ${featureName}`}><IconButton type="button" aria-label={`Remove feature ${featureName}`} size="1" variant="ghost" color="gray" onClick={() => setRemovingFeature(!removingFeature)}><Trash2 size={14} /></IconButton></Tooltip>}
        </div>
        <label className={layoutStyles["configuration-field"]}><span className={layoutStyles["configuration-field-label"]}>Feature name</span>
          <FeatureNameField value={featureName} onCommit={setFeatureName} invalid={Boolean(nameError)} describedBy={nameError ? "feature-error" : undefined} />
        </label>
        {nameError && <p className={layoutStyles["configuration-field-error"]} id="feature-error" role="alert">{nameError}</p>}
        {removingFeature && <div className={repositoryStyles.confirm}><span>Remove {featureName} and its settings from the design?</span><Button variant="soft" color="gray" size="1" onClick={() => setRemovingFeature(false)}>Cancel</Button><Button color="red" size="1" onClick={() => { removeFeature(featureName); setShowFeature(false); setRemovingFeature(false); }}>Remove</Button></div>}
      </> : <>
        <div className={repositoryStyles.line}><h3>Features<span>{featureNames.length}</span></h3>
          <HelpButton label="About client features" heading="Client features">Each feature owns a user-facing part of the application. Select a feature to edit its name and settings.</HelpButton></div>
        <p className={repositoryStyles.note}>Group screens and logic by what people do. Add a task like checkout, or select a feature to rename it.</p>
        {featureUnits.length > 0 && <RepositoryUnitList units={featureUnits} label="Features" selectedPath={selectedFeaturePath} onSelect={(path) => {
          focusDetail.current = true;
          if (onSelectFeaturePath) onSelectFeaturePath(path);
          else {
            const unit = featureUnits.find((item) => item.path === path);
            if (unit) selectFeatureName(unit.id);
          }
          setShowFeature(true);
        }} />}
        <form className={repositoryStyles.addUnit} onSubmit={add}>
          <TextField.Root size="2" aria-label="New feature name" placeholder="New feature name" value={newFeatureName} onChange={(event) => setNewFeatureName(event.target.value)} aria-invalid={Boolean(addError)} aria-describedby={addError ? "add-feature-error" : undefined} />
          <Button size="2" variant="soft" type="submit" aria-label="Add feature" disabled={!newFeatureName.trim() || Boolean(addError)}><Plus size={15} />Add</Button>
        </form>
        {addError && <p className={layoutStyles["configuration-field-error"]} id="add-feature-error" role="alert">{addError}</p>}
      </>}
    </section>
    <section className={`${layoutStyles["configuration-section"]}`}><h3 className={layoutStyles["configuration-section-label"]}>Workspace details</h3>
      <p className={repositoryStyles.note}>The identity names this app in the project. Its root determines where the source and tests go.</p>
      <div className={layoutStyles.workspaceFields}>
        <label className={layoutStyles["configuration-field"]}><span className={layoutStyles["configuration-field-label"]}>Application identity</span>
          <TextField.Root value={applicationId} onChange={(event) => setApplicationIdentity(event.target.value)} aria-invalid={Boolean(applicationError)} aria-describedby={applicationError ? "application-error" : undefined} />
        </label>
        <label className={layoutStyles["configuration-field"]}><span className={layoutStyles["configuration-field-label"]}>Application root</span>
          <TextField.Root value={application?.root ?? ""} onChange={(event) => setApplicationRoot(event.target.value)} aria-invalid={Boolean(applicationError)} aria-describedby={applicationError ? "application-error" : undefined} />
        </label>
      </div>
      {applicationError && <p className={layoutStyles["configuration-field-error"]} id="application-error" role="alert">{applicationError}</p>}
      <details className={layoutStyles.derivedPaths}><summary><FolderTree size={14} aria-hidden="true" />Generated paths</summary>
        <dl data-testid="application-derived-paths" className={layoutStyles["application-derived-paths"]}><div><dt>Source</dt><dd><code>{project.design.paths.source}</code></dd></div><div><dt>Features</dt><dd><code>{project.design.paths.features}</code></dd></div><div><dt>Seed tests</dt><dd><code>{project.design.paths.tests}</code></dd></div></dl>
      </details>
      {repositoryApplicationId && <RepositorySystemIntegrations system={repositorySystem} applicationId={repositoryApplicationId} profile="client" />}
    </section>
    {transportEditor}
  </>;
}
