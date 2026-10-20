import { TextField } from "@radix-ui/themes";
import { seedRuntimeCatalog, type SeedRuntime } from "@repoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import { StatusBadge } from "@web/shared/ui/fields.js";

import type { ConfigurationProps } from "@web/features/structure/ui/configuration-panel.types.js";
import { catalog } from "@web/features/structure/ui/structure-model.js";

export function ConfigurationProject({ featureNames, featureName, setFeatureName, selectFeatureName, addFeature, removeFeature, rootPaths, setRootEnabled, runtime, setRuntime, valid }: ConfigurationProps): ReactElement {
  const [newFeatureName, setNewFeatureName] = useState("");
  const featureNameFormatIsValid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName.trim());
  const featureNameIsReserved = ["__proto__", "constructor", "prototype", "repository"].includes(featureName.trim());
  const featureNameIsDuplicate = featureNames.filter((name) => name.trim() === featureName.trim()).length > 1;
  const featureNameError = featureNameIsReserved ? "This name is reserved. Choose a different feature name." : featureNameIsDuplicate ? "Each feature needs a unique name." : "Start with a letter. Use letters, numbers, hyphens or underscores.";
  return <>
    <div className="profile-card"><div><strong>Feature layered</strong><span>Decision-based architecture</span></div><StatusBadge>v{catalog.version}</StatusBadge></div>
    <section className="config-section"><h3 className="section-label">FEATURES</h3>
      <div className="feature-instance-list" role="group" aria-label="Feature instances">{featureNames.map((name) => <div className="feature-instance" key={name}><button type="button" className="feature-instance-select" aria-current={name === featureName ? "true" : undefined} onClick={() => selectFeatureName(name)}>{name}</button>{featureNames.length > 1 && <button type="button" className="feature-instance-remove" aria-label={`Remove feature ${name}`} onClick={() => removeFeature(name)}>Remove</button>}</div>)}</div>
      <form className="add-feature-form" onSubmit={(event) => { event.preventDefault(); addFeature(newFeatureName); setNewFeatureName(""); }}><TextField.Root aria-label="New feature name" placeholder="billing" value={newFeatureName} onChange={(event) => setNewFeatureName(event.target.value)} /><button type="submit" disabled={!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(newFeatureName.trim()) || featureNames.includes(newFeatureName.trim())}>Add feature</button></form>
      <label className="field"><span className="field-label">Feature name</span><TextField.Root aria-label="Feature name" value={featureName} onChange={(event) => setFeatureName(event.target.value)} aria-invalid={!valid} aria-describedby={!valid ? "feature-error" : undefined} placeholder="orders" /></label>
      {!valid ? <p className="field-error" id="feature-error" role="alert">{featureNameFormatIsValid && !featureNameIsReserved && !featureNameIsDuplicate ? "Another feature name needs attention before export." : featureNameError}</p> : <p className="field-hint">One business capability, one owner.</p>}
    </section>
    <section className="config-section project-selection-section"><h3 className="section-label">PROJECT ROOTS</h3>
      <p className="field-hint">Choose the shared roots included in this seed.</p>
      {(["packages", "tests"] as const).map((root) => <label className="root-toggle" key={root}><span>{root}/</span><input type="checkbox" aria-label={`Include ${root} root`} checked={rootPaths[root] !== null} onChange={(event) => setRootEnabled(root, event.target.checked)} /></label>)}
    </section>
    <section className="config-section project-runtime-section"><h3 className="section-label">RUNTIME FOUNDATION</h3>
      <label className="field"><span className="field-label">Runtime</span><select aria-label="Runtime foundation" value={runtime ?? ""} onChange={(event) => setRuntime(event.target.value ? event.target.value as SeedRuntime : null)}>
        <option value="">Foundation only</option>
        {Object.entries(seedRuntimeCatalog).map(([id, definition]) => <option key={id} value={id}>{definition.label} (v{definition.version})</option>)}
      </select></label>
      <p className="field-hint">{runtime ? seedRuntimeCatalog[runtime].description : "Creates the architecture and tooling foundation without claiming to be a runnable application."}</p>
    </section>
  </>;
}
