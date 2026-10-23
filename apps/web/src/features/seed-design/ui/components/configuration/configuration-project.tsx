import { TextField } from "@radix-ui/themes";
import { useState, type ReactElement } from "react";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { StatusBadge } from "@web/shared/ui/fields.js";

import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationSeedPresetPicker } from "@web/features/seed-design/ui/components/configuration/configuration-seed-preset-picker.js";

export function ConfigurationProject({ featureNames, featureName, setFeatureName, selectFeatureName, addFeature, removeFeature, applications, paths, project, setRootEnabled, setApplicationIdentity, setApplicationRoot, projectionError, applySeedPreset }: ConfigurationProps): ReactElement {
  const [newFeatureName, setNewFeatureName] = useState("");
  const featureNameFormatIsValid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const featureNameIsReserved = ["__proto__", "constructor", "prototype", "repository", "feature-template"].includes(featureName.trim());
  const featureNameIsDuplicate = featureNames.filter((name) => name.trim() === featureName.trim()).length > 1;
  const featureNameError = featureNameIsReserved ? "This name is reserved. Choose a different feature name." : featureNameIsDuplicate ? "Each feature needs a unique name." : "Start with a letter. Use letters, numbers, hyphens or underscores.";
  const featureNameIsValid = featureNameFormatIsValid && !featureNameIsReserved && !featureNameIsDuplicate;
  const applicationId = Object.keys(applications)[0] ?? "";
  const application = applications[applicationId];
  const applicationError = projectionError && (projectionError.startsWith("applications.") || projectionError.startsWith("Invalid application identity") || projectionError.includes("exactly one application")) ? projectionError : null;
  return <>
    <div className="profile-card"><div><strong>Feature layered</strong><span>Decision-based architecture</span></div><StatusBadge>v{catalog.version}</StatusBadge></div>
    <ConfigurationSeedPresetPicker applySeedPreset={applySeedPreset} />
    <section className="config-section"><h3 className="section-label">FEATURES</h3>
      <div className="feature-instance-list" role="group" aria-label="Feature instances">{featureNames.map((name) => <div className="feature-instance" key={name}><button type="button" className="feature-instance-select" aria-current={name === featureName ? "true" : undefined} onClick={() => selectFeatureName(name)}>{name}</button>{featureNames.length > 1 && <button type="button" className="feature-instance-remove" aria-label={`Remove feature ${name}`} onClick={() => removeFeature(name)}>Remove</button>}</div>)}</div>
      <form className="add-feature-form" onSubmit={(event) => { event.preventDefault(); addFeature(newFeatureName); setNewFeatureName(""); }}><TextField.Root aria-label="New feature name" placeholder="billing" value={newFeatureName} onChange={(event) => setNewFeatureName(event.target.value)} /><button type="submit" disabled={!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(newFeatureName.trim()) || featureNames.includes(newFeatureName.trim())}>Add feature</button></form>
      <label className="field"><span className="field-label">Feature name</span><TextField.Root aria-label="Feature name" value={featureName} onChange={(event) => setFeatureName(event.target.value)} aria-invalid={!featureNameIsValid} aria-describedby={!featureNameIsValid ? "feature-error" : undefined} placeholder="orders" /></label>
      {!featureNameIsValid ? <p className="field-error" id="feature-error" role="alert">{featureNameError}</p> : <p className="field-hint">One business capability, one owner.</p>}
    </section>
    <section className="config-section project-selection-section"><h3 className="section-label">PROJECT ROOTS</h3>
      <label className="field"><span className="field-label">Application identity</span><TextField.Root aria-label="Application identity" value={applicationId} onChange={(event) => setApplicationIdentity(event.target.value)} aria-invalid={Boolean(applicationError)} aria-describedby={applicationError ? "application-error" : "application-hint"} placeholder="client" /></label>
      <label className="field"><span className="field-label">Application root</span><TextField.Root aria-label="Application root" value={application?.root ?? ""} onChange={(event) => setApplicationRoot(event.target.value)} aria-invalid={Boolean(applicationError)} aria-describedby={applicationError ? "application-error" : "application-root-hint"} placeholder="client" /></label>
      {applicationError && <p className="field-error" id="application-error" role="alert">{applicationError}</p>}
      <p className="field-hint" id="application-hint">One React application owns its identity, source, feature and test paths.</p>
      <dl className="application-derived-paths"><div><dt>Source</dt><dd><code>{project.design.paths.source}</code></dd></div><div><dt>Features</dt><dd><code>{project.design.paths.features}</code></dd></div><div><dt>Client tests</dt><dd><code>{project.design.paths.tests}</code></dd></div></dl>
      <p className="field-hint" id="application-root-hint">Source, feature and test folders are derived from the application root.</p>
      <p className="field-hint">Choose optional shared project roots.</p>
      <label className="root-toggle"><span>packages/</span><input type="checkbox" aria-label="Include packages root" checked={paths.packages !== null} onChange={(event) => setRootEnabled("packages", event.target.checked)} /></label>
    </section>
    <section className="config-section project-runtime-section"><h3 className="section-label">APPLICATION PLATFORM</h3>
      <div className="profile-card"><div><strong>React + Vite + TypeScript</strong><span>Runnable application foundation</span></div><StatusBadge>fixed</StatusBadge></div>
      <p className="field-hint">Every seed includes this application platform. Architecture choices and optional integrations remain configurable.</p>
    </section>
  </>;
}
