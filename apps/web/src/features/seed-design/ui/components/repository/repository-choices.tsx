import { createPortableArchitecture, type PortableArchitecture, type ServerArchitectureConfig } from "@monoatlas/analyzer/architecture";
import { type ReactElement } from "react";

import { updateRepositoryChoice } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryModelConfig, RepositoryModelInspection } from "@monoatlas/analyzer/architecture";

interface RepositoryChoicesProps {
  inspection: RepositoryModelInspection;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => void;
}

export function RepositoryChoices({ inspection, onEdit }: RepositoryChoicesProps): ReactElement | null {
  const options = inspection.options;
  const applicationId = inspection.applicationId;
  if ((!options || options.apiVersion === "monoatlas.server-architecture-options/v1") && !inspection.portableOptions) return null;
  const portableOptions = inspection.portableOptions;
  const portable = portableOptions?.current ?? createPortableArchitecture({});
  const packageFeature = inspection.scope.kind === "package" ? inspection.scope.feature : undefined;
  const changePortable = (change: (current: PortableArchitecture) => PortableArchitecture | null) => onEdit((config) => {
    if (inspection.packageId) {
      const pkg = config.packages[inspection.packageId];
      if (!pkg || !portableOptions) return config;
      const updated = change(portable);
      const policy = packageFeature && pkg.policy.features
        ? { ...pkg.policy, features: { ...pkg.policy.features, [packageFeature]: { ...pkg.policy.features[packageFeature], portable: updated } } }
        : { ...pkg.policy, portable: updated };
      return { ...config, packages: { ...config.packages, [inspection.packageId]: { ...pkg, policy } } };
    }
    if (applicationId && inspection.unitId && portableOptions?.profile === "node-server") {
      const app = config.applications[applicationId];
      if (!app || app.profile.id !== "node-server" || !app.architecture) return config;
      const architecture = app.architecture as ServerArchitectureConfig;
      const module = architecture.modules[inspection.unitId];
      if (!module) return config;
      const modules = { ...architecture.modules, [inspection.unitId]: { ...module, portable: change(portable) } };
      return { ...config, applications: { ...config.applications, [applicationId]: { ...app, architecture: { ...architecture, modules } } } };
    }
    return config;
  });
  const portableSection = portableOptions && <section className={styles.stack} aria-label="Portable architecture choices">
    <p className={styles.note}>Owner: {inspection.packageId ?? inspection.unitId} · profile: {portableOptions.profile} · layout: {portableOptions.layout}. Choices apply only to this source owner.</p>
    {portableOptions.extensions.map((extension) => <label className={styles.field} key={extension.id}>
      <span>{extension.label}</span>
      <select aria-label={extension.label} value={String(extension.current)} onChange={(event) => changePortable((current) =>
        ({ ...current, ...createPortableArchitecture({ ...current.extensions, [extension.id]: event.target.value === "true" }, current.decisions, current.sourceRoots) }))}>
        {extension.options.map((option) => <option key={String(option.value)} value={String(option.value)} disabled={!option.available}
          title={option.reasons.map((reason) => reason.message).join(" ")}>{option.value ? "Enabled" : "Disabled"}{!option.available ? ` — ${option.reasons.map((reason) => reason.message).join(" ")}` : ""}</option>)}
      </select>
      <small>{extension.description}</small>
    </label>)}
    {portableOptions.decisions.map((decision) => <label className={styles.field} key={decision.id}>
      <span>{decision.label}</span>
      <select aria-label={decision.label} value={decision.current} onChange={(event) => changePortable((current) =>
        ({ ...current, ...createPortableArchitecture(current.extensions, { ...current.decisions, [decision.id]: event.target.value }, current.sourceRoots) }))}>
        {decision.options.map((option) => <option key={option.value} value={option.value} disabled={!option.available}
          title={option.reasons.map((reason) => reason.message).join(" ")}>{option.label}{!option.available ? ` — ${option.reasons.map((reason) => reason.message).join(" ")}` : ""}</option>)}
      </select>
      <small>{decision.description} Owner: {decision.module}.</small>
    </label>)}
    {portableOptions.sourceRoots.required && <label className={styles.field}>Library source roots
      <input key={portableOptions.sourceRoots.current.join(",")} aria-label="Library source roots"
        defaultValue={portableOptions.sourceRoots.current.join(", ")} placeholder="src/orders, src/shared"
        onBlur={(event) => {
          const sourceRoots = event.target.value.split(",").map((item) => item.trim()).filter(Boolean);
          if (sourceRoots.join(",") !== portable.sourceRoots.join(",")) changePortable((current) => ({ ...current, sourceRoots }));
        }} />
      <small>{portableOptions.sourceRoots.reason ?? "Comma-separated package-relative directories. These roots scope library checks for flat or unresolved automatic layouts."}</small>
    </label>}
    {!portableOptions.sourceRoots.required && <label className={styles.field}>Static assets directory
      <input key={portable.assets ?? ""} aria-label="Static assets directory" defaultValue={portable.assets ?? ""} placeholder="assets"
        onBlur={(event) => {
          const assets = event.target.value.trim();
          if (assets === (portable.assets ?? "")) return;
          changePortable((current) => assets ? { ...current, assets }
            : createPortableArchitecture(current.extensions, current.decisions, current.sourceRoots));
        }} />
      <small>Enter a directory relative to this owner to enable static asset placement checks.</small>
    </label>}
    {portableOptions.current && <button type="button" onClick={() => changePortable(() => null)}>Remove portable choices</button>}
    {portableOptions.issue && <p role="status" className={styles.note}>Current selection needs attention: {portableOptions.issue}</p>}
  </section>;
  if (!options || options.apiVersion === "monoatlas.server-architecture-options/v1") return portableSection ?? null;
  if (options.apiVersion === "monoatlas.package-architecture-options/v1") {
    const packageId = inspection.packageId;
    const { feature } = options.options.scope;
    if (!packageId) return null;
    return <section className={styles.stack} aria-label="Package architecture choices">
      {portableSection}
      {options.decisions.map((decision) => <label className={styles.field} key={decision.id}>
        <span>{decision.label}</span>
        <small>Owner: {packageId} · scope: {feature ?? "package"} · source: {decision.current.source}</small>
        <select aria-label={decision.label} value={decision.current.value === null ? "" : String(decision.current.value)} onChange={(event) => {
          const value = decision.id === "ports-and-adapters" ? event.target.value === "true"
            : event.target.value === "" ? null : event.target.value;
          onEdit((config) => {
            const pkg = config.packages[packageId];
            if (!pkg) return config;
            if (feature) {
              const current = pkg.policy.features?.[feature];
              if (!current) return config;
              const layout = decision.id === "ports-and-adapters"
                ? value ? current.portsAndAdaptersLayout ?? "flat" : null : value as "flat" | "directional";
              const features = { ...pkg.policy.features, [feature]: { ...current, portsAndAdapters: layout !== null, portsAndAdaptersLayout: layout } };
              return { ...config, packages: { ...config.packages, [packageId]: { ...pkg, policy: { ...pkg.policy, features } } } };
            }
            const policy = decision.id === "ports-and-adapters"
              ? { ...pkg.policy, portsAndAdapters: value as boolean,
                portsAndAdaptersLayout: value ? pkg.policy.portsAndAdaptersLayout ?? "flat" : null }
              : { ...pkg.policy, portsAndAdaptersLayout: value as "flat" | "directional" | null };
            return { ...config, packages: { ...config.packages, [packageId]: { ...pkg, policy } } };
          });
        }}>
          {decision.current.value === null && <option value="" disabled>Choose an available option</option>}
          {decision.options.map((option) => <option key={String(option.value)} value={String(option.value)} disabled={!option.available}
            title={option.reasons.map((reason) => reason.message).join(" ")}>{decision.id === "ports-and-adapters" ? option.value ? "Enabled" : "Disabled"
              : option.value === "flat" ? "Flat" : "Directional"}{!option.available ? ` — ${option.reasons.map((reason) => reason.message).join(" ")}` : ""}</option>)}
        </select>
        <small>{decision.description} Affects: {decision.affects.join(", ")}.</small>
      </label>)}
    </section>;
  }
  if (!applicationId) return null;
  return <section className={styles.stack} aria-label="Client choices">
    {portableSection}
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
