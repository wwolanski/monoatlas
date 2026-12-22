import { createPortableArchitecture, getUiPresentationDecisionOptions, type PortableArchitecture, type ServerArchitectureConfig } from "@monoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import { updateRepositoryChoice } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryModelConfig, RepositoryModelInspection } from "@monoatlas/analyzer/architecture";

interface RepositoryChoicesProps {
  config: RepositoryModelConfig;
  inspection: RepositoryModelInspection;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig) => string | null;
}

const uiDecisionIds = ["ui-style-integrity", "ui-dom-contracts", "ui-presentation-policy", "ui-host-preferences"] as const;
type UiDecisionId = typeof uiDecisionIds[number];
const uiDecisionOptions = getUiPresentationDecisionOptions();
const uiDecisionOptionById = new Map(uiDecisionOptions.map((option) => [option.id, option]));
const uiDecisionLabels: Record<UiDecisionId, string> = {
  "ui-style-integrity": "UI style integrity",
  "ui-dom-contracts": "DOM and CSS contracts",
  "ui-presentation-policy": "Presentation signal policy",
  "ui-host-preferences": "Host preference policy",
};
const uiDecisionExamples = Object.fromEntries(uiDecisionIds.map((id) => [id, uiDecisionOptionById.get(id)?.example ?? {}])) as Record<UiDecisionId, object>;

function exampleForOwner(value: unknown, owner: string): unknown {
  if (value === "application:web") return owner;
  if (Array.isArray(value)) return value.map((item) => exampleForOwner(item, owner));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, exampleForOwner(item, owner)]));
  return value;
}

function decisionRecord(current: Record<string, unknown>, id: string, value: unknown): Record<string, unknown> {
  const next = { ...current };
  if (value === null && id !== "typed-switch-exhaustiveness") delete next[id];
  else next[id] = value;
  return next;
}

function updateUiDecision(config: RepositoryModelConfig, inspection: RepositoryModelInspection, id: UiDecisionId | "typed-switch-exhaustiveness", value: unknown): RepositoryModelConfig {
  const applicationId = inspection.applicationId;
  if (applicationId) {
    const application = config.applications[applicationId];
    if (!application?.architecture || application.profile.id !== "react-client") return config;
    const architecture = application.architecture as { decisions: Record<string, unknown>; features?: Record<string, { decisions: Record<string, unknown> }> };
    if (inspection.unitId && architecture.features?.[inspection.unitId]) {
      const current = architecture.features[inspection.unitId];
      return { ...config, applications: { ...config.applications, [applicationId]: { ...application,
        architecture: { ...architecture, features: { ...architecture.features, [inspection.unitId]: {
          ...current, decisions: decisionRecord(current.decisions, id, value),
        } } } as typeof application.architecture } } };
    }
    return { ...config, applications: { ...config.applications, [applicationId]: { ...application,
      architecture: { ...architecture, decisions: decisionRecord(architecture.decisions, id, value) } as typeof application.architecture } } };
  }
  const packageId = inspection.packageId;
  if (!packageId) return config;
  const pkg = config.packages[packageId];
  if (!pkg) return config;
  const feature = inspection.scope.kind === "package" ? inspection.scope.feature : undefined;
  if (id === "typed-switch-exhaustiveness") {
    const policy = feature && pkg.policy.features?.[feature]
      ? { ...pkg.policy, features: { ...pkg.policy.features, [feature]: { ...pkg.policy.features[feature], typedSwitchExhaustiveness: value as true | null } } }
      : { ...pkg.policy, typedSwitchExhaustiveness: value as true | null };
    return { ...config, packages: { ...config.packages, [packageId]: { ...pkg, policy } } };
  }
  const portable = feature ? pkg.policy.features?.[feature]?.portable : pkg.policy.portable;
  const startingPortable = portable ?? createPortableArchitecture({ ui: true });
  const nextPortable = { ...startingPortable, extensions: { ...startingPortable.extensions, ui: true },
    decisions: decisionRecord(startingPortable.decisions, id, value) as typeof startingPortable.decisions };
  const policy = feature && pkg.policy.features?.[feature]
    ? { ...pkg.policy, features: { ...pkg.policy.features, [feature]: { ...pkg.policy.features[feature], portable: nextPortable } } }
    : { ...pkg.policy, portable: nextPortable };
  return { ...config, packages: { ...config.packages, [packageId]: { ...pkg, policy } } };
}

function UiPresentationChoices({ config, inspection, onEdit }: RepositoryChoicesProps): ReactElement | null {
  const application = inspection.applicationId ? config.applications[inspection.applicationId] : undefined;
  const pkg = inspection.packageId ? config.packages[inspection.packageId] : undefined;
  const feature = inspection.scope.kind === "package" ? inspection.scope.feature : undefined;
  const uiContracts = (inspection as RepositoryModelInspection & { uiContracts?: readonly unknown[] }).uiContracts ?? [];
  const portable = feature ? pkg?.policy.features?.[feature]?.portable : pkg?.policy.portable;
  const architecture = application?.architecture as { decisions?: Record<string, unknown>; features?: Record<string, { decisions: Record<string, unknown> }> } | undefined;
  const decisions = application ? inspection.unitId && architecture?.features?.[inspection.unitId]
    ? architecture.features[inspection.unitId].decisions : architecture?.decisions ?? {} : portable?.decisions ?? {};
  const typedSwitch = application ? decisions["typed-switch-exhaustiveness"] : feature
    ? pkg?.policy.features?.[feature]?.typedSwitchExhaustiveness : pkg?.policy.typedSwitchExhaustiveness;
  const exampleOwner = application
    ? feature ? `business-unit:${inspection.applicationId}:${feature}` : `application:${inspection.applicationId}`
    : feature ? `package:${inspection.packageId}:${feature}` : `package:${inspection.packageId}`;
  const [drafts, setDrafts] = useState<Partial<Record<UiDecisionId, string>>>({});
  const [notice, setNotice] = useState("");
  const save = (id: UiDecisionId): void => {
    try {
      const example = exampleForOwner(uiDecisionExamples[id], exampleOwner);
      const value: unknown = JSON.parse(drafts[id] ?? JSON.stringify(decisions[id] ?? example, null, 2));
      const issue = onEdit((current) => updateUiDecision(current, inspection, id, value));
      setNotice(issue ?? `${uiDecisionLabels[id]} saved.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const selected = uiDecisionIds.filter((id) => decisions[id] !== undefined && decisions[id] !== null);
  const eligible = Boolean(application?.profile.id === "react-client" || pkg);
  if (!eligible) return null;
  const ownerScope = feature ? `scope: ${feature}` : pkg ? "scope: package" : "scope: application";
  return <section className={styles.stack} aria-label="UI presentation decisions">
    <p className={styles.note}>These declarations are opt-in and belong to this owner. The shared architecture validator checks every saved value.</p>
    {notice && <p role="status" className={styles.note}>{notice}</p>}
    {uiDecisionIds.map((id) => {
      const current = decisions[id];
      const value = current ?? exampleForOwner(uiDecisionExamples[id], exampleOwner);
      const source = drafts[id] ?? JSON.stringify(value, null, 2);
      return <details className={styles.disclosure} key={id}>
        <summary>{uiDecisionLabels[id]} · {current === undefined || current === null ? "not selected" : "configured"}</summary>
        <label className={styles.field}>{uiDecisionLabels[id]} JSON<textarea aria-label={`${uiDecisionLabels[id]} JSON`} rows={10} spellCheck={false} value={source}
          onChange={(event) => setDrafts((existing) => ({ ...existing, [id]: event.target.value }))} /></label>
        <small>{uiDecisionOptionById.get(id)?.description} Owner: {inspection.packageId ?? inspection.applicationId} · {ownerScope}.</small>
        <details><summary>Expected JSON shape</summary><pre>{JSON.stringify(uiDecisionOptionById.get(id)?.schema, null, 2)}</pre></details>
        <button type="button" onClick={() => save(id)}>Save {uiDecisionLabels[id]}</button>
        {current !== undefined && current !== null && <button type="button" onClick={() => {
          const issue = onEdit((configValue) => updateUiDecision(configValue, inspection, id, null));
          setNotice(issue ?? `${uiDecisionLabels[id]} removed.`);
        }}>Remove declaration</button>}
      </details>;
    })}
    {(pkg || application) && <label className={styles.field}>Typed switch exhaustiveness
      <select aria-label="Typed switch exhaustiveness" value={typedSwitch === true ? "true" : "inherit"} onChange={(event) => {
        const value = event.target.value === "inherit" ? null : event.target.value === "true";
        const issue = onEdit((current) => updateUiDecision(current, inspection, "typed-switch-exhaustiveness", value));
        setNotice(issue ?? "Typed switch setting saved.");
      }}><option value="inherit">Not selected</option><option value="true">Enabled</option></select>
      <small>Owner: {inspection.packageId ?? inspection.applicationId} · {ownerScope}. This is independent from UI style and DOM declarations.</small>
    </label>}
    {selected.length > 0 && <small>Configured here: {selected.map((id) => uiDecisionLabels[id]).join(", ")}.</small>}
    <details><summary>Inspected DOM and CSS contracts ({uiContracts.length})</summary>
      {uiContracts.length ? <pre>{JSON.stringify(uiContracts, null, 2)}</pre> : <p className={styles.note}>No declared contracts apply to this path.</p>}
    </details>
  </section>;
}

export function RepositoryChoices({ config, inspection, onEdit }: RepositoryChoicesProps): ReactElement | null {
  const options = inspection.options;
  const applicationId = inspection.applicationId;
  const app = applicationId ? config.applications[applicationId] : undefined;
  const hasUiOwner = app?.profile.id === "react-client" || Boolean(inspection.packageId);
  if ((!options || options.apiVersion === "monoatlas.server-architecture-options/v1") && !inspection.portableOptions && !hasUiOwner) return null;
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
  if (!options || options.apiVersion === "monoatlas.server-architecture-options/v1") return <>
    {portableSection}
    <UiPresentationChoices config={config} inspection={inspection} onEdit={onEdit} />
  </>;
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
      <UiPresentationChoices config={config} inspection={inspection} onEdit={onEdit} />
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
    <UiPresentationChoices config={config} inspection={inspection} onEdit={onEdit} />
  </section>;
}
