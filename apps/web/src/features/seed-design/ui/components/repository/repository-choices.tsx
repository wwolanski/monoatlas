import { type ReactElement } from "react";

import { updateRepositoryChoice } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryModelConfig, RepositoryModelInspection } from "@repoatlas/analyzer/architecture";

interface RepositoryChoicesProps {
  inspection: RepositoryModelInspection;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => void;
}

export function RepositoryChoices({ inspection, onEdit }: RepositoryChoicesProps): ReactElement {
  const options = inspection.options;
  const applicationId = inspection.applicationId;
  if (!options || !applicationId) return <p>There are no architecture choices for this boundary.</p>;
  if (options.apiVersion === "repoatlas.server-architecture-options/v1") return <section className={styles.stack} aria-label="Server choices">
    <h3>Server decisions</h3>
    {options.decisions.map((decision) => <label className={styles.field} key={decision.id}>
      <span>{decision.label} · owner {decision.module} · scope {decision.scope}</span>
      <span>{decision.description}</span>
      <select aria-label={decision.label} value={String(decision.current.value)} onChange={(event) => {
        const enabled = event.target.value === "true";
        onEdit((config) => {
          const app = config.applications[applicationId];
          const architecture = app.architecture;
          if (architecture?.profile !== "module-layered" || !inspection.unitId) return config;
          return { ...config, applications: { ...config.applications, [applicationId]: { ...app, architecture: { ...architecture,
            modules: { ...architecture.modules, [inspection.unitId]: { portsAndAdapters: enabled } } } } } };
        });
      }}>{decision.options.map((option) => <option key={String(option.value)} value={String(option.value)}>{String(option.value)}</option>)}</select>
      <small>Affects: {decision.affects.join(", ")}. Execution: not-run.</small>
    </label>)}
  </section>;
  return <section className={styles.stack} aria-label="Client choices">
    <h3>Client decisions</h3>
    {options.decisions.map((decision) => <label className={styles.field} key={decision.id}>
      <span>{decision.label}</span>
      <small>Owner: {decision.module} · scope: {decision.scope} · source: {decision.current.source} · activation: {decision.current.active ? "active" : "inactive"}</small>
      <select aria-label={decision.label} value={decision.current.value ?? ""} onChange={(event) => onEdit((config) => updateRepositoryChoice(config, applicationId, inspection.unitId, "decisions", decision.id, event.target.value))}>
        {decision.current.value === null && <option value="">Inactive</option>}
        {decision.options.map((option) => <option key={option.value} value={option.value} disabled={!option.available} title={option.reasons.map((reason) => reason.message).join(" ")}>{option.label}{!option.available ? ` — ${option.reasons.map((reason) => reason.message).join(" ")}` : ""}</option>)}
      </select>
      <small>{decision.description} Affects: {decision.affects.join(", ")}.</small>
    </label>)}
    {options.extensions.map((extension) => <label className={styles.field} key={extension.id}>
      <span>{extension.label}</span>
      <select aria-label={extension.label} value={String(extension.current.enabled)} onChange={(event) => onEdit((config) => updateRepositoryChoice(config, applicationId, inspection.unitId, "extensions", extension.id, event.target.value === "true"))}>
        {extension.options.map((option) => <option key={String(option.value)} value={String(option.value)} disabled={!option.available}>{String(option.value)}{!option.available ? ` — ${option.reasons.map((reason) => reason.message).join(" ")}` : ""}</option>)}
      </select>
      <small>{extension.description} Source: {extension.current.source}.</small>
    </label>)}
    {options.presets.map((preset) => <label className={styles.field} key={preset.module}>
      <span>{preset.label} preset</span>
      <select aria-label={`${preset.label} preset`} value={preset.current?.preset ?? ""} onChange={(event) => {
        const selected = preset.options.find((option) => option.value === event.target.value);
        if (selected) onEdit((config) => updateRepositoryChoice(config, applicationId, inspection.unitId, "presets", preset.module, { preset: selected.value, version: selected.version }));
      }}><option value="">No preset</option>{preset.options.map((option) => <option key={option.value} value={option.value} disabled={!option.available}>{option.label}</option>)}</select>
    </label>)}
  </section>;
}
