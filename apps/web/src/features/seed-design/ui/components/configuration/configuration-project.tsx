import { TextField } from "@radix-ui/themes";
import { useState, type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { StatusBadge } from "@web/shared/ui/fields.js";

import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";

export function ConfigurationProject({ featureNames, featureName, setFeatureName, selectFeatureName, addFeature, removeFeature, rootPaths, setRootEnabled, setSourcePath, projectionError }: ConfigurationProps): ReactElement {
  const [newFeatureName, setNewFeatureName] = useState("");
  const featureNameFormatIsValid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const featureNameIsReserved = ["__proto__", "constructor", "prototype", "repository", "feature-template"].includes(featureName.trim());
  const featureNameIsDuplicate = featureNames.filter((name) => name.trim() === featureName.trim()).length > 1;
  const featureNameError = featureNameIsReserved ? "This name is reserved. Choose a different feature name." : featureNameIsDuplicate ? "Each feature needs a unique name." : "Start with a letter. Use letters, numbers, hyphens or underscores.";
  const featureNameIsValid = featureNameFormatIsValid && !featureNameIsReserved && !featureNameIsDuplicate;
  const sourcePathError = projectionError?.startsWith("paths.source") ? projectionError : null;
  return <>
    <div className="profile-card"><div><strong>Feature layered</strong><span>Decision-based architecture</span></div><StatusBadge>v{catalog.version}</StatusBadge></div>
    <section className="config-section"><h3 className="section-label">FEATURES</h3>
      <div className="feature-instance-list" role="group" aria-label="Feature instances">{featureNames.map((name) => <div className="feature-instance" key={name}><button type="button" className="feature-instance-select" aria-current={name === featureName ? "true" : undefined} onClick={() => selectFeatureName(name)}>{name}</button>{featureNames.length > 1 && <button type="button" className="feature-instance-remove" aria-label={`Remove feature ${name}`} onClick={() => removeFeature(name)}>Remove</button>}</div>)}</div>
      <form className="add-feature-form" onSubmit={(event) => { event.preventDefault(); addFeature(newFeatureName); setNewFeatureName(""); }}><TextField.Root aria-label="New feature name" placeholder="billing" value={newFeatureName} onChange={(event) => setNewFeatureName(event.target.value)} /><button type="submit" disabled={!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(newFeatureName.trim()) || featureNames.includes(newFeatureName.trim())}>Add feature</button></form>
      <label className="field"><span className="field-label">Feature name</span><TextField.Root aria-label="Feature name" value={featureName} onChange={(event) => setFeatureName(event.target.value)} aria-invalid={!featureNameIsValid} aria-describedby={!featureNameIsValid ? "feature-error" : undefined} placeholder="orders" /></label>
      {!featureNameIsValid ? <p className="field-error" id="feature-error" role="alert">{featureNameError}</p> : <p className="field-hint">One business capability, one owner.</p>}
    </section>
    <section className="config-section project-selection-section"><h3 className="section-label">PROJECT ROOTS</h3>
      <div className="source-path-options" role="group" aria-label="Suggested application directories">{["client", "frontend", "web"].map((directory) => <button type="button" key={directory} aria-pressed={rootPaths.source === `${directory}/src`} onClick={() => setSourcePath(`${directory}/src`)}>{directory}</button>)}</div>
      <label className="field"><span className="field-label">Source path</span><TextField.Root aria-label="Source path" value={rootPaths.source} onChange={(event) => setSourcePath(event.target.value)} aria-invalid={Boolean(sourcePathError)} aria-describedby={sourcePathError ? "source-path-error" : "source-path-hint"} placeholder="client/src" /></label>
      {sourcePathError && <p className="field-error" id="source-path-error" role="alert">{sourcePathError}</p>}
      <p className="field-hint" id="source-path-hint">Path relative to the repository. Choose a suggestion or enter any source directory.</p>
      <p className="field-hint">Choose optional shared project roots. Browser tests are part of every runnable app.</p>
      <label className="root-toggle"><span>packages/</span><input type="checkbox" aria-label="Include packages root" checked={rootPaths.packages !== null} onChange={(event) => setRootEnabled("packages", event.target.checked)} /></label>
      <div className="root-toggle"><span>e2e/</span><span className="field-hint">Browser test starter · included in seed</span></div>
    </section>
    <section className="config-section project-runtime-section"><h3 className="section-label">APPLICATION PLATFORM</h3>
      <div className="profile-card"><div><strong>React + Vite + TypeScript</strong><span>Runnable application foundation</span></div><StatusBadge>fixed</StatusBadge></div>
      <p className="field-hint">Every seed includes this application platform. Architecture choices and optional integrations remain configurable.</p>
    </section>
  </>;
}
