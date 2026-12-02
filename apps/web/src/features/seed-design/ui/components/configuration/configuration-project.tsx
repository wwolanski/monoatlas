import { Button, IconButton, TextField, Tooltip } from "@radix-ui/themes";
import { AppWindow, FolderTree, Plus, Trash2 } from "lucide-react";
import { useState, type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

import { featureNameError } from "@web/features/seed-design/domain/feature-name.js";
import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { FeatureNameField } from "@web/features/seed-design/ui/components/configuration/feature-name-field.js";

export function ConfigurationProject({ featureNames, featureName, setFeatureName, addFeature, removeFeature, applications, project, setApplicationIdentity, setApplicationRoot, projectionError }: ConfigurationProps): ReactElement {
  const [newFeatureName, setNewFeatureName] = useState("");
  const selectedIndex = featureNames.indexOf(featureName);
  const nameError = featureNameError(featureName, featureNames.filter((_, index) => index !== selectedIndex));
  const addError = newFeatureName ? featureNameError(newFeatureName, featureNames) : null;
  const applicationId = Object.keys(applications)[0] ?? "";
  const application = applications[applicationId];
  const applicationError = projectionError && (projectionError.startsWith("applications.") || projectionError.startsWith("Invalid application identity") || projectionError.includes("exactly one application")) ? projectionError : null;
  return <>
    <div className={layoutStyles.projectProfile} role="group" aria-label="Application platform">
      <span className={layoutStyles.platformIcon}><AppWindow size={18} aria-hidden="true" /></span>
      <div><strong>Feature layered</strong><small>React + Vite + TypeScript</small></div>
      <small title="Architecture catalog version">v{catalog.version}</small>
    </div>
    <section className={layoutStyles["configuration-section"]}>
      <h3 className={layoutStyles["configuration-section-label"]}>Features</h3>
      <div className={layoutStyles.featureRow}>
        <label className={layoutStyles["configuration-field"]}><span className={layoutStyles["configuration-field-label"]}>Feature name</span>
          <FeatureNameField value={featureName} onCommit={setFeatureName} invalid={Boolean(nameError)} describedBy={nameError ? "feature-error" : undefined} />
        </label>
        {featureNames.length > 1 && <Tooltip content={`Remove ${featureName}`}><IconButton type="button" aria-label={`Remove feature ${featureName}`} size="2" variant="ghost" color="gray" onClick={() => removeFeature(featureName)}><Trash2 size={15} /></IconButton></Tooltip>}
      </div>
      {nameError && <p className={layoutStyles["configuration-field-error"]} id="feature-error" role="alert">{nameError}</p>}
      <form className={layoutStyles["add-feature-form"]} onSubmit={(event) => {
        event.preventDefault();
        if (!newFeatureName || addError) return;
        addFeature(newFeatureName.trim());
        setNewFeatureName("");
      }}>
        <TextField.Root aria-label="New feature name" placeholder="New feature name" value={newFeatureName} onChange={(event) => setNewFeatureName(event.target.value)} aria-invalid={Boolean(addError)} aria-describedby={addError ? "add-feature-error" : undefined} />
        <Button type="submit" size="2" variant="soft" aria-label="Add feature" disabled={!newFeatureName || Boolean(addError)}><Plus size={14} />Add</Button>
      </form>
      {addError && <p className={layoutStyles["configuration-field-error"]} id="add-feature-error" role="alert">{addError}</p>}
    </section>
    <section className={layoutStyles["configuration-section"]}><h3 className={layoutStyles["configuration-section-label"]}>Workspace</h3>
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
        <dl data-testid="application-derived-paths" className={layoutStyles["application-derived-paths"]}><div><dt>Source</dt><dd><code>{project.design.paths.source}</code></dd></div><div><dt>Features</dt><dd><code>{project.design.paths.features}</code></dd></div><div><dt>Client tests</dt><dd><code>{project.design.paths.tests}</code></dd></div></dl>
      </details>
    </section>
  </>;
}
