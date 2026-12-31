import { serverModuleBoundaryPaths } from "@monoatlas/analyzer/architecture";
import { ChevronRight, Folder } from "lucide-react";

import { packageResponsibilities } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import { NodeDecisions } from "@web/features/architecture-explorer/ui/components/inspector/node-decisions.js";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { OwnerArchitectureChoice, RepositoryBusinessUnit, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

function LocationLinks({ locations, onSelect }: { locations: readonly { label: string; path: string }[]; onSelect: (path: string) => void }): ReactElement {
  return <ul className={cx("location-links")}>{locations.map(({ label, path }) => <li key={path}><button type="button" onClick={() => onSelect(path)}>
    <Folder size={14} aria-hidden="true" /><span>{label}</span><ChevronRight size={14} aria-hidden="true" />
  </button></li>)}</ul>;
}

export function UnitLocations({ units, onSelect }: { units: readonly RepositoryBusinessUnit[]; onSelect: (path: string) => void }): ReactElement | null {
  if (!units.length) return null;
  const label = units[0].kind === "module" ? "Modules" : "Features";
  if (units.length > 8) return <label className={cx("unit-picker")}>{label}<select aria-label={`Inspect ${label.toLowerCase()}`} value="" onChange={(event) => onSelect(event.target.value)}>
    <option value="" disabled>Choose a {units[0].kind}…</option>{units.map((unit) => <option key={unit.path} value={unit.path}>{unit.id}</option>)}
  </select></label>;
  return <section aria-label={`Inspect ${label.toLowerCase()}`}><h3 className={cx("inspector-subheading")}>{label}<span>{units.length}</span></h3>
    <LocationLinks locations={units.map((unit) => ({ label: unit.id, path: unit.path }))} onSelect={onSelect} />
  </section>;
}

function applicationRuntimeLocations(app: RepositoryModelReference["applications"][number] | undefined,
  choice: "fastify" | "schedule" | "workers" | "portsAndAdapters" | "ports-and-adapters-layout"): { label: string; path: string }[] {
  const architecture = app?.server?.architecture;
  if (!architecture || !app) return [];
  const inWorkspace = (file: string): string => app.root === "." ? file : `${app.root}/${file}`;
  if (choice === "fastify" && architecture.fastify) {
    return [{ path: inWorkspace(architecture.fastify.entry.file), label: `HTTP factory · ${architecture.fastify.entry.file}` }];
  }
  if (choice === "schedule" && architecture.schedule) {
    return [
      { path: inWorkspace(architecture.schedule.bootstrap.file), label: `Schedule startup · ${architecture.schedule.bootstrap.file}` },
      { path: inWorkspace(architecture.schedule.entry.file), label: `Schedule entry · ${architecture.schedule.entry.file}` },
    ];
  }
  if (choice === "workers" && architecture.workers) {
    return [
      { path: inWorkspace(architecture.workers.bootstrap.file), label: `Worker startup · ${architecture.workers.bootstrap.file}` },
      { path: inWorkspace(architecture.workers.entry.file), label: `Worker entry · ${architecture.workers.entry.file}` },
      ...(architecture.workers.adapter.kind === "custom"
        ? [{ path: inWorkspace(architecture.workers.adapter.file), label: `Worker adapter · ${architecture.workers.adapter.file}` }]
        : []),
    ];
  }
  return [];
}

function choiceOwnerId(owner: OwnerArchitectureChoice["owner"]): string | null {
  if (owner.kind === "application") return owner.applicationId;
  if (owner.kind === "business-unit") return owner.unitId;
  if (owner.kind === "package") return owner.packageId;
  if (owner.kind === "technical") return owner.technicalId;
  return owner.kind === "repository" ? "repository" : null;
}

function ChoiceOrigins({ choices, onSelect, onConfigure }: {
  choices: readonly OwnerArchitectureChoice[];
  onSelect: (path: string) => void;
  onConfigure?: (id: string, owner: string) => void;
}): ReactElement | null {
  const declarations = choices.filter(({ edit }) => edit !== undefined);
  if (!declarations.length) return null;
  const levels = { profile: "Shared profile", owner: "Owner", "owner-template": "Owner template", unit: "Unit override", preset: "Preset" };
  return <details className={cx("inspector-disclosure")}><summary>Configuration sources</summary>
    <dl className={cx("inspection-facts")}>{declarations.map(({ id, kind, owner, value, active, blockedBy, path, source, edit }) =>
      <div key={`${kind}:${path}`}><dt>{id}</dt><dd>
        <code>{JSON.stringify(value)}</code>{active === false && <small>{blockedBy?.length ? `Requires ${blockedBy.join(", ")}` : "Inactive"}</small>}
        {source.level && <div>{levels[source.level]}{source.preset ? ` · ${source.preset.id} v${source.preset.version}` : ""}</div>}
        {source.declared && (source.file
          ? <button type="button" className={cx("configuration-source-link")} aria-label={`Open configuration source ${source.file}`}
            onClick={() => onSelect(source.file!)}><code>{`${source.file}#${source.keys?.join(".")}`}</code></button>
          : <><code>{source.path}</code>{onConfigure && choiceOwnerId(owner) &&
            <button type="button" className={cx("configuration-source-link")} aria-label={`Open setting source ${id}`}
              onClick={() => onConfigure(id, choiceOwnerId(owner)!)}>
              Open this setting in Architecture Explorer
            </button>}</>)}
        {edit && (!source.declared || path !== source.path) &&
          <div>Edit <code>{edit.file ? `${edit.file}#${edit.keys.join(".")}` : edit.logicalKeys.join(".")}</code></div>}
      </dd></div>)}</dl>
  </details>;
}

type RepositoryDecisionsProps = Parameters<typeof RepositoryDecisionDetails>[0] & {
  onConfigureChoice?: (id: string, owner: string) => void;
};

export function RepositoryDecisions(props: RepositoryDecisionsProps): ReactElement {
  return <><ChoiceOrigins choices={props.inspection.ownerChoices?.choices ?? []} onSelect={props.onSelect} onConfigure={props.onConfigureChoice} /><RepositoryDecisionDetails {...props} /></>;
}

function RepositoryDecisionDetails({ inspection, app, config, onSelect }: {
  inspection: RepositoryModelInspection;
  app?: RepositoryModelReference["applications"][number];
  config: RepositoryModelConfig;
  onSelect: (path: string) => void;
}): ReactElement {
  const options = inspection.options;
  const pkg = inspection.packageId ? config.packages[inspection.packageId] : null;
  const reference = app?.references.find((item) => item.nodes.some((node) => node.owner === inspection.unitId)) ?? app?.references[0];
  if (options?.apiVersion === "monoatlas.architecture-options/v1" && reference && inspection.context) {
    return <NodeDecisions options={options} decisions={inspection.context.decisions} origins={inspection.node && "provenance" in inspection.node ? inspection.node.provenance ?? [] : []}
      presets={inspection.context.presets} reference={reference} />;
  }
  if (options?.apiVersion === "monoatlas.server-architecture-options/v1" && options.options.choices.length) {
    const unit = app?.units.find(({ id }) => id === inspection.unitId);
    const boundary = app?.server && unit ? serverModuleBoundaryPaths(app.server.architecture, unit.id, unit.path) : null;
    return <div className={cx("node-tab-content")}>{options.options.choices.map((choice) => {
      const runtimeId = choice.id === "http" ? "fastify" : choice.id === "ports-and-adapters" ? "portsAndAdapters" : choice.id;
      const paths = !boundary ? [] : choice.id === "ports-and-adapters-layout"
        ? [boundary.portsIn, boundary.portsOut, boundary.adaptersIn, boundary.adaptersOut]
        : [boundary.ports, boundary.adapters];
      const locations = unit ? paths.filter((path) => path !== null)
        .map((path) => ({ path, label: path.slice(unit.path.length + 1) + "/" }))
        : choice.current ? applicationRuntimeLocations(app, runtimeId) : [];
      const selected = typeof choice.current === "boolean" ? choice.current ? "Enabled" : "Disabled"
        : choice.current === null ? "Unavailable" : choice.current === "directional" ? "Directional" : "Flat";
      return <section key={choice.id} className={cx("node-choice")}>
        <h3>{choice.label}</h3><strong>{selected}</strong>
        <p>{choice.options.find(({ value }) => value === choice.current)?.description}</p>
        <span className={cx("choice-source")}>{unit ? `Module · ${inspection.unitId}` : `Application · ${app?.root ?? inspection.path}`}</span>
        {locations.length > 0 && <LocationLinks locations={locations} onSelect={onSelect} />}
      </section>;
    })}</div>;
  }
  if (pkg) {
    const contract = pkg.contract;
    return <div className={cx("node-tab-content")}><section>
      <h3 className={cx("inspector-subheading")}>Package contract</h3>
      <dl className={cx("inspection-facts")}>
        {contract && <><div><dt>Responsibility</dt><dd>{packageResponsibilities[contract.kind].label}</dd></div>
          <div><dt>Distribution</dt><dd>{contract.distribution === "source" ? "Private source package" : "Built package"}</dd></div></>}
        <div><dt>Layout</dt><dd>{pkg.policy.layout}</dd></div>
        <div><dt>Dependencies</dt><dd>{pkg.policy.allowedDependencies?.join(", ") ?? "Unrestricted"}{pkg.policy.allowedDependencies?.length === 0 && "None allowed"}</dd></div>
      </dl></section></div>;
  }
  const units = !inspection.unitId && app?.units.length ? app.units : [];
  return <div className={cx("node-tab-content")}><p className={cx("inspector-empty")}>{units.length
    ? "Choose a business unit to inspect its architecture decisions." : "No architecture decisions are declared for this location."}</p>
    <UnitLocations units={units} onSelect={onSelect} />
  </div>;
}
