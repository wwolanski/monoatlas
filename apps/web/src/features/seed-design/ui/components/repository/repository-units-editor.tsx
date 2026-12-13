import { Button, IconButton, Switch, TextField } from "@radix-ui/themes";
import { ArrowLeft, ChevronRight, Database, Layers3, Plus, Plug, Trash2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";

import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { Entity } from "@web/shared/ui/components/entity.js";
import { HelpButton } from "@web/shared/ui/components/help-button.js";

import { featureNameError } from "@web/features/seed-design/domain/feature-name.js";
import { updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryModelConfig, RepositoryModelReference } from "@monoatlas/analyzer/architecture";

export function RepositoryUnitList({ units, label, onSelect, selectedPath }: {
  units: readonly { id: string; path: string }[];
  label: string;
  onSelect: (path: string, button?: HTMLButtonElement) => void;
  selectedPath?: string;
}): ReactElement {
  return <ul className={styles.unitList} aria-label={label}>
    {units.map((entry) => <li key={entry.id}><button type="button" className={styles.unitLink} data-unit-path={entry.path} aria-current={selectedPath === entry.path ? "true" : undefined} onClick={(event) => onSelect(entry.path, event.currentTarget)}>
      <Layers3 size={15} aria-hidden="true" /><span>{entry.id}</span><ChevronRight size={14} aria-hidden="true" />
    </button></li>)}
  </ul>;
}

interface RepositoryUnitsEditorProps {
  application: RepositoryModelReference["applications"][number];
  config: RepositoryModelConfig;
  unitId: string | null;
  selectedPath?: string;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig, path?: string) => string | null;
  onSelect: (path: string, button?: HTMLButtonElement) => void;
}

export function RepositoryUnitsEditor({ application, config, unitId, onEdit, onSelect, selectedPath }: RepositoryUnitsEditorProps): ReactElement {
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const isServer = application.profile.id === "node-server";
  const label = isServer ? "module" : "feature";
  const units = application.units;
  const names = units.map(({ id }) => id);
  const suggestion = ["orders", "billing", "inventory", "shipping"].find((id) => !names.includes(id)) ?? "";
  const invalid = featureNameError(name, names)?.replace("feature", label) ??
    (!/^[a-z][a-z0-9-]*$/.test(name.trim()) ? "Use lowercase letters, digits and hyphens." : null);
  const unit = units.find(({ id }) => id === unitId);
  const panel = useRef<HTMLElement>(null);
  const focusPath = useRef<string | null>(null);
  const navigate = (path: string, button?: HTMLButtonElement): void => {
    focusPath.current = unit?.path ?? path;
    onSelect(path, button);
  };
  useLayoutEffect(() => {
    if (!focusPath.current) return;
    const target = unitId ? panel.current?.querySelector<HTMLButtonElement>("[data-unit-back]")
      : panel.current?.querySelector<HTMLElement>(`[data-unit-path="${CSS.escape(focusPath.current)}"]`);
    target?.focus();
    focusPath.current = null;
  }, [unitId]);
  const add = (event: FormEvent): void => {
    event.preventDefault();
    if (invalid) return;
    const id = name.trim();
    const error = onEdit((config) => updateRepositoryUnits(config, application.id, [...units.map((entry) => entry.id), id]));
    setProblem(error);
    if (!error) { setName(""); setAdding(false); }
  };
  if (unit) return <section ref={panel} className={styles.section} aria-label={isServer ? "Modules" : "Features"}>
    <button data-unit-back className={styles.back} type="button" onClick={() => navigate(application.root)}><ArrowLeft size={14} />All {label}s</button>
      <RepositoryUnitDetail key={unit.id} application={application} config={config} unitId={unit.id} onEdit={onEdit} />
  </section>;
  return <section ref={panel} className={styles.units} data-owner-kind={application.profile.id} data-tone={workspacePresentation[application.profile.id].tone} aria-label={isServer ? "Modules" : "Features"}>
    <h2><Entity kind={isServer ? "module" : "feature"} size={23} />{isServer ? "Modules" : "Features"}
      <HelpButton label={isServer ? "About server modules" : "About client features"} heading={isServer ? "Server modules" : "Client features"}>
        {isServer ? "Each module owns one business area, such as billing. Select a module to configure its boundaries." : "Each feature owns a user-facing part of the application. Add the first feature to open its configuration."}
      </HelpButton><small>{units.length}</small></h2>
    <p className={styles.note}>{isServer ? "Open a module to choose its storage and how it connects to other code."
      : "A feature groups the screens and logic for one task, such as checkout."}</p>
    {units.length > 0 && <RepositoryUnitList units={units} label={isServer ? "Modules" : "Features"} onSelect={navigate} selectedPath={selectedPath} />}
    {adding ? <form className={styles.newUnit} onSubmit={add}>
      <label className={styles.field} htmlFor="unit-name">New {label} name</label>
      <div className={styles.addUnit}>
        <TextField.Root size="2" id="unit-name" required autoFocus aria-invalid={Boolean(invalid)} aria-describedby="unit-guide"
          value={name} onFocus={(event) => event.target.select()} onChange={(event) => { setName(event.target.value); setProblem(null); }} />
        <Button size="2" variant="soft" type="submit" disabled={Boolean(invalid)}>Add</Button>
        <IconButton type="button" aria-label="Cancel" size="1" variant="ghost" color="gray" onClick={() => setAdding(false)}><X size={15} /></IconButton>
      </div>
      <p className={styles.note} id="unit-guide" role={invalid || problem ? "alert" : undefined}>{problem ?? invalid ?? "Creates a folder for " + name.trim() + " in this application."}</p>
    </form> : <Button size="2" variant="soft" type="button" onClick={() => { setName(suggestion); setAdding(true); setProblem(null); }}><Plus size={14} />Add {label}</Button>}
  </section>;
}

export function RepositoryUnitDetail({ application, config, unitId, onEdit }: Pick<RepositoryUnitsEditorProps, "application" | "config" | "onEdit"> & { unitId: string }): ReactElement {
  const [removing, setRemoving] = useState(false);
  const label = application.profile.id === "node-server" ? "module" : "feature";
  const architecture = application.server?.architecture;
  const module = architecture?.modules[unitId];
  const portsEnabled = module?.portsAndAdapters ?? false;
  const uses = [
    architecture?.fastify?.modules[unitId] && "HTTP routes",
    ...architecture?.schedule?.jobs.filter((job) => job.handler.module === unitId).map((job) => "job " + job.id) ?? [],
    ...architecture?.workers?.consumers.filter((worker) => worker.handler.module === unitId).map((worker) => "consumer " + worker.id) ?? [],
  ].filter(Boolean);
  const storageSupport = config.system && unitId === "notes"
    ? "The Notes system seed supports memory and PostgreSQL. PostgreSQL adds DATABASE_URL, migration, readiness, and dedicated integration-test requirements."
    : config.system && unitId === "inventory"
      ? "The inventory example only supports in-memory storage."
      : "This records the choice in your design. File generation depends on the server template.";
  return <div className={styles.moduleDetail} data-owner-kind={application.profile.id} data-tone={workspacePresentation[application.profile.id].tone}>
      <div className={styles.line}><h4><Entity kind="decision" size={23} /> {architecture ? "Module decisions" : unitId}</h4>
        <IconButton title={`Remove ${label}`} aria-label={`Remove ${label} ${unitId}`} type="button" variant="ghost" size="1" color="gray" onClick={() => setRemoving(!removing)}><Trash2 size={14} /></IconButton>
      </div>
      {uses.length > 0 && <p className={styles.note}>Used by {uses.join(", ")}.</p>}
      {architecture && <p className={styles.note}>A port describes what the module needs, such as saving an order. An adapter provides the code that does it.</p>}
      {architecture && <label className={styles.choice} data-muted={!portsEnabled || undefined}><span><strong className={styles.withIcon}><Plug size={15} />Ports and adapters</strong><small>{portsEnabled
        ? module?.portsAndAdaptersLayout === "directional" ? "Ports and adapters use matching in/ and out/ directories." : "Repository contracts live in ports/ and implementations in adapters/."
        : "Contracts and implementations live directly in their module layers."}</small></span><Switch size="1" aria-label="Ports and adapters" checked={portsEnabled} onCheckedChange={(enabled) => onEdit((config) => {
        const app = config.applications[application.id];
        const contract = app.architecture;
        if (contract?.profile !== "module-layered") return config;
        const nextModule = { ...contract.modules[unitId], portsAndAdapters: enabled };
        if (!enabled) {
          delete nextModule.portsAndAdaptersLayout;
        }
        return { ...config, applications: { ...config.applications, [application.id]: { ...app, architecture: { ...contract, modules: { ...contract.modules, [unitId]: nextModule } } } } };
      })} /></label>}
      {architecture && module && portsEnabled && <label className={styles.field}>Ports and adapters layout<select aria-label={`${unitId} ports and adapters layout`}
        value={module.portsAndAdaptersLayout ?? "flat"} onChange={(event) => onEdit((config) => {
          const app = config.applications[application.id];
          const contract = app.architecture;
          if (contract?.profile !== "module-layered") return config;
          const nextModule = { ...contract.modules[unitId], portsAndAdaptersLayout: event.target.value as "flat" | "directional" };
          return { ...config, applications: { ...config.applications, [application.id]: { ...app, architecture: {
            ...contract, modules: { ...contract.modules, [unitId]: nextModule },
          } } } };
        })}>
        <option value="flat">Flat</option><option value="directional">In and out</option>
      </select><small>Use a flat layout for a few connections. Split incoming and outgoing connections as the module grows.</small></label>}
      {architecture && module && <label className={styles.field}><span className={styles.withIcon}><Database size={15} />Storage adapter</span><select aria-label={`${unitId} storage adapter`} value={module.storage ?? ""} onChange={(event) => onEdit((config) => {
        const app = config.applications[application.id];
        const contract = app.architecture;
        if (contract?.profile !== "module-layered") return config;
        const nextModule = { ...contract.modules[unitId] };
        if (event.target.value === "") delete nextModule.storage;
        else nextModule.storage = event.target.value as "memory" | "postgres";
        return { ...config, applications: { ...config.applications, [application.id]: { ...app, architecture: {
          ...contract, modules: { ...contract.modules, [unitId]: nextModule },
        } } } };
      })}>
        <option value="">Not declared</option><option value="memory">Memory</option>
        <option value="postgres" disabled={Boolean(config.system && unitId === "inventory")}>PostgreSQL</option>
      </select><small>{module.storage === "memory" ? "Keep records in this process. Restarting clears them." : module.storage === "postgres"
        ? "Keep records in a PostgreSQL database across restarts." : "Choose Memory to try the module locally or PostgreSQL to keep data across restarts."}</small><small>{storageSupport}</small></label>}
      {removing && <div className={styles.confirm}><span>Remove {unitId} and its settings from the design? {uses.length > 0 && "This also removes its links to " + uses.join(", ") + "."}</span><Button variant="soft" color="gray" size="1" onClick={() => setRemoving(false)}>Cancel</Button><Button color="red" size="1" onClick={() => onEdit((config) => updateRepositoryUnits(config, application.id, application.units.filter((entry) => entry.id !== unitId).map((entry) => entry.id)), application.root)}>Remove</Button></div>}
    </div>;
}
