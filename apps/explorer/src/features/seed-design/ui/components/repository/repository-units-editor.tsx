import { Button, IconButton, Switch, TextField } from "@radix-ui/themes";
import { ArrowLeft, ChevronRight, Layers3, Plus, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";

import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import { updateRepositoryUnits } from "@explorer/features/seed-design/domain/repository-draft.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryModelConfig, RepositoryModelReference } from "@monoatlas/analyzer/architecture";

export function RepositoryUnitList({ units, label, onSelect, selectedPath }: {
  units: readonly { id: string; path: string }[];
  label: string;
  onSelect: (path: string) => void;
  selectedPath?: string;
}): ReactElement {
  return <ul className={styles.unitList} aria-label={label}>
    {units.map((entry) => <li key={entry.id}><button type="button" className={styles.unitLink} data-unit-path={entry.path} aria-current={selectedPath === entry.path ? "true" : undefined} onClick={() => onSelect(entry.path)}>
      <Layers3 size={15} aria-hidden="true" /><span>{entry.id}</span><ChevronRight size={14} aria-hidden="true" />
    </button></li>)}
  </ul>;
}

interface RepositoryUnitsEditorProps {
  application: RepositoryModelReference["applications"][number];
  config: RepositoryModelConfig;
  unitId: string | null;
  onEdit: (update: (config: RepositoryModelConfig) => RepositoryModelConfig, path?: string) => string | null;
  onSelect: (path: string) => void;
}

export function RepositoryUnitsEditor({ application, config, unitId, onEdit, onSelect }: RepositoryUnitsEditorProps): ReactElement {
  const [name, setName] = useState("");

  const isServer = application.profile.id === "node-server";
  const label = isServer ? "module" : "feature";
  const units = application.units;
  const unit = units.find(({ id }) => id === unitId);
  const panel = useRef<HTMLElement>(null);
  const focusPath = useRef<string | null>(null);
  const navigate = (path: string): void => {
    focusPath.current = unit?.path ?? path;
    onSelect(path);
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
    const id = name.trim();
    const error = onEdit((config) => updateRepositoryUnits(config, application.id, [...units.map((entry) => entry.id), id]));
    if (!error) setName("");
  };
  if (unit) return <section ref={panel} className={styles.section} aria-label={isServer ? "Modules" : "Features"}>
    <button data-unit-back className={styles.back} type="button" onClick={() => navigate(application.root)}><ArrowLeft size={14} />All {label}s</button>
      <RepositoryUnitDetail key={unit.id} application={application} config={config} unitId={unit.id} onEdit={onEdit} />
  </section>;
  return <section ref={panel} className={styles.section} aria-label={isServer ? "Modules" : "Features"}>
    <div className={styles.line}><h3>{isServer ? "Modules" : "Features"}<span>{units.length}</span></h3>
      <HelpButton label={isServer ? "About server modules" : "About client features"} heading={isServer ? "Server modules" : "Client features"}>
        {isServer ? "Each module owns one business area, such as billing. Select a module to configure its boundaries." : "Each feature owns a user-facing part of the application. Add the first feature to open its configuration."}
      </HelpButton></div>
    {units.length > 0 && <RepositoryUnitList units={units} label={isServer ? "Modules" : "Features"} onSelect={navigate} />}
    <form className={styles.addUnit} onSubmit={add}>
      <TextField.Root size="2" required pattern="[a-z][a-z0-9\-]*" aria-label={`New ${label} name`} placeholder={`New ${label} name`} value={name} onChange={(event) => setName(event.target.value)} />
      <Button size="2" variant="soft" type="submit" disabled={!name.trim() || units.some(({ id }) => id === name.trim())}><Plus size={14} />Add</Button>
    </form>

  </section>;
}

function RepositoryUnitDetail({ application, config, unitId, onEdit }: Pick<RepositoryUnitsEditorProps, "application" | "config" | "onEdit"> & { unitId: string }): ReactElement {
  const [removing, setRemoving] = useState(false);
  const label = application.profile.id === "node-server" ? "module" : "feature";
  const architecture = application.server?.architecture;
  const module = architecture?.modules[unitId];
  const portsEnabled = module?.portsAndAdapters ?? false;
  const storageSupport = config.system && unitId === "notes"
    ? "The Notes system seed supports memory and PostgreSQL. PostgreSQL adds DATABASE_URL, migration, readiness, and dedicated integration-test requirements."
    : config.system && unitId === "inventory"
      ? "The Inventory reservation seed currently supports memory storage only; it does not generate a PostgreSQL adapter."
      : "Storage is an optional module declaration. A selected adapter is generated only when the owning server seed supports it.";
  return <div className={styles.moduleDetail}>
      <div className={styles.line}><h4>{unitId}</h4>
        <IconButton title={`Remove ${label}`} aria-label={`Remove ${label} ${unitId}`} type="button" variant="ghost" size="1" color="gray" onClick={() => setRemoving(!removing)}><Trash2 size={14} /></IconButton>
      </div>
      {architecture && <label className={styles.choice} data-muted={!portsEnabled || undefined}><span><strong>Ports and adapters</strong><small>{portsEnabled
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
      </select><small>The selected layout applies to both ports and adapters.</small></label>}
      {architecture && module && <label className={styles.field}>Storage adapter<select aria-label={`${unitId} storage adapter`} value={module.storage ?? ""} onChange={(event) => onEdit((config) => {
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
      </select><small>{storageSupport}</small></label>}
      {removing && <div className={styles.confirm}><span>Remove {unitId} and its settings from the design?</span><Button variant="soft" color="gray" size="1" onClick={() => setRemoving(false)}>Cancel</Button><Button color="red" size="1" onClick={() => onEdit((config) => updateRepositoryUnits(config, application.id, application.units.filter((entry) => entry.id !== unitId).map((entry) => entry.id)), application.root)}>Remove</Button></div>}
    </div>;
}
