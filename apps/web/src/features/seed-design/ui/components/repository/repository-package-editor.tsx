import { packageFeatureRoot, packageLayerDefaults, renderPackageBlueprint } from "@monoatlas/analyzer/architecture";
import { FileCode2, LockKeyhole } from "lucide-react";
import { useId, useState, type Dispatch, type FormEvent, type ReactElement, type SetStateAction } from "react";

import { packageEnvironments, packageResponsibilities } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { Entity } from "@web/shared/ui/components/entity.js";

import { repositoryPackageKinds } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { PackageCapability, PackageContract, RepositoryPackage } from "@monoatlas/analyzer/architecture";

interface RepositoryPackageEditorProps {
  value: RepositoryPackage;
  section: "project" | "dependencies";
  onSave: (value: RepositoryPackage) => string | null | void;
}

export function PackageOverview({ value }: { value: RepositoryPackage }): ReactElement {
  const entries = Object.entries(value.contract?.entries ?? {});
  return <>
    <h2><Entity kind="public-files" size={23} />Public files<small>{entries.length}</small></h2>
    <p className={styles.note}>{value.contract ? packageResponsibilities[value.contract.kind].description : "Choose a responsibility in Package contract to define public files."}</p>
    {entries.map(([key, entry]) => <div key={key} className={styles.publicFile}>
      <strong>Import as</strong><code>{value.name}{key === "." ? "" : key.slice(1)}</code>
      <strong>Source</strong><code>{entry.source}</code>
      <strong>Runs in</strong><span>{entry.capabilities.map((id) => packageEnvironments[id]).join(", ") || "No runtime required"}</span>
    </div>)}
  </>;
}

function PackageDependencyFields({ value, capabilities, setCapabilities, unrestricted, setUnrestricted, dependencies, setDependencies }: {
  value: RepositoryPackage;
  capabilities: readonly PackageCapability[];
  setCapabilities: (value: readonly PackageCapability[]) => void;
  unrestricted: boolean;
  setUnrestricted: (value: boolean) => void;
  dependencies: string;
  setDependencies: (value: string) => void;
}): ReactElement {
  const requiredBy = (capability: PackageCapability) => Object.values(value.contract?.entries ?? {})
    .filter((entry) => entry.capabilities.includes(capability)).map((entry) => entry.source);
  return <>
        <fieldset className={styles.checks}><legend>Supported runtimes</legend>
          <p className={styles.note}>Choose where this code can run. Public files require the runtimes listed in the package contract.</p>
          {(Object.keys(packageEnvironments) as PackageCapability[]).map((capability) => {
            const files = requiredBy(capability);
            return <label className={styles.check} key={capability}>
              <input type="checkbox" aria-label={packageEnvironments[capability]} checked={capabilities.includes(capability)}
                disabled={files.length > 0} onChange={(event) => setCapabilities(event.target.checked ? [...capabilities, capability] : capabilities.filter((entry) => entry !== capability))} />
              <span>{packageEnvironments[capability]}{files.length > 0 && <small><LockKeyhole size={12} />Required by {files.join(", ")}</small>}</span>
            </label>;
          })}
        </fieldset>
        <h3 className={styles.withIcon}><Entity kind="dependencies" size={23} />Package imports</h3>
        <label className={styles.check}><input type="checkbox" checked={unrestricted} onChange={(event) => setUnrestricted(event.target.checked)} />Allow any package dependency</label>
        {unrestricted && <p className={styles.note}>Turn this off to limit imports to a list of approved npm packages.</p>}
        {!unrestricted && <label className={styles.field}>Allowed dependency names<input value={dependencies} onChange={(event) => setDependencies(event.target.value)} placeholder="@example/contracts, @example/core" /><small>Comma-separated npm names. Leave empty to allow none.</small></label>}
      </>;
}

function PackageArchitectureFields({ featureLayered, packageLayout, featureNames, setFeatureNames, featureList, features, setFeatures,
  savedFeatures, entryText, setEntryText, portsEligible, portsAndAdapters, setPortsAndAdapters, portsAndAdaptersLayout, setPortsAndAdaptersLayout }: {
  featureLayered: boolean;
  packageLayout: RepositoryPackage["policy"]["layout"] | "legacy-features";
  featureNames: string;
  setFeatureNames: (value: string) => void;
  featureList: string[];
  features: NonNullable<RepositoryPackage["policy"]["features"]>;
  setFeatures: (value: NonNullable<RepositoryPackage["policy"]["features"]>) => void;
  savedFeatures: NonNullable<RepositoryPackage["policy"]["features"]>;
  entryText: Record<string, string>;
  setEntryText: (value: Record<string, string>) => void;
  portsEligible: boolean;
  portsAndAdapters: boolean;
  setPortsAndAdapters: (value: boolean) => void;
  portsAndAdaptersLayout: "flat" | "directional" | null;
  setPortsAndAdaptersLayout: Dispatch<SetStateAction<"flat" | "directional" | null>>;
}): ReactElement {
  return <>
      {featureLayered && <fieldset className={styles.checks}><legend>Package features</legend>
        <label className={styles.field}>Feature names<input aria-label="Feature names" value={featureNames}
          placeholder="orders, payments" onChange={(event) => setFeatureNames(event.target.value)} />
          <small>Separate names with commas. Each feature has its own layers. Editing this list changes the configuration and leaves source files in place.</small>
        </label>
        {featureList.map((id) => <label key={id} className={styles.field}>{id} · Ports and adapters
          <select aria-label={`Ports and adapters for ${id}`} value={features[id]?.portsAndAdaptersLayout ?? "off"}
            onChange={(event) => {
              const layout = event.target.value === "off" ? null : event.target.value as "flat" | "directional";
              setFeatures({ ...features, [id]: { ...features[id], portsAndAdapters: layout !== null,
                portsAndAdaptersLayout: layout } });
            }}>
            <option value="off">Off</option><option value="flat">Flat</option><option value="directional">Directional (in/out)</option>
          </select>
        </label>)}
        {packageLayout === "feature-layered" && featureList.map((id) => <label key={`${id}-entries`} className={styles.field}>{id} · Public entries
          <input aria-label={`Public entries for ${id}`} value={entryText[id] ?? savedFeatures[id]?.publicEntries?.join(", ") ?? ""}
            placeholder="api.ts, model.ts" onChange={(event) => setEntryText({ ...entryText, [id]: event.target.value })} />
          <small>List optional files beside the required index.ts. Separate names with commas.</small>
        </label>)}
      </fieldset>}
      {portsEligible && <fieldset className={styles.checks}><legend>Ports and adapters</legend>
        <label className={styles.check}><input type="checkbox" aria-label="Enable ports and adapters" checked={portsAndAdapters} onChange={(event) => {
          setPortsAndAdapters(event.target.checked);
          if (!event.target.checked) setPortsAndAdaptersLayout(null);
          else setPortsAndAdaptersLayout((current) => current ?? "flat");
        }} />Enable ports and adapters</label>
        {portsAndAdapters && <label className={styles.field}>Layout<select aria-label="Ports and adapters layout" value={portsAndAdaptersLayout ?? "flat"}
          onChange={(event) => setPortsAndAdaptersLayout(event.target.value as "flat" | "directional")}>
          <option value="flat">Flat (ports/ and adapters/)</option><option value="directional">Directional (in/ and out/)</option>
        </select><small>Choose the package convention used for ports and adapters.</small></label>}
      </fieldset>}
  </>;
}

function PackagePublicEntries({ changingKind, entries, name }: {
  changingKind: boolean;
  entries: PackageContract["entries"] | undefined;
  name: string;
}): ReactElement {
  return <>
      {changingKind && <p className={styles.note}>Changing responsibility replaces public entries and default runtimes with the selected blueprint.</p>}
      {entries && Object.keys(entries).length > 0 && <section className={styles.packageEntries}>
        <h3 className={styles.withIcon}><FileCode2 size={16} />Public files</h3>
        <p className={styles.note}>Other workspaces use the import name. The source file determines what they can access.</p>
        {Object.entries(entries).map(([key, entry]) => <dl key={key}>
          <div><dt>Import</dt><dd><code>{name}{key === "." ? "" : key.replace(/^\./, "")}</code></dd></div>
          <div><dt>Source</dt><dd><code>{entry.source}</code></dd></div>
          <div><dt>Runs in</dt><dd>{entry.capabilities.map((capability) => packageEnvironments[capability]).join(", ") || "No runtime required"}</dd></div>
        </dl>)}
      </section>}
  </>;
}

function PackageProjectFields({ value, name, setName, kind, setKind, distribution, setDistribution, packageLayout, setPackageLayout,
  policyEnabled, setPolicyEnabled, sourceLint, setSourceLint, legacyFeatures, featureLayered, blueprintFor, setCapabilities,
  setEntries, setError, roleHint, distributionHint }: {
  value: RepositoryPackage;
  name: string; setName: (value: string) => void;
  kind: PackageContract["kind"] | ""; setKind: (value: PackageContract["kind"] | "") => void;
  distribution: PackageContract["distribution"]; setDistribution: (value: PackageContract["distribution"]) => void;
  packageLayout: RepositoryPackage["policy"]["layout"] | "legacy-features"; setPackageLayout: (value: RepositoryPackage["policy"]["layout"] | "legacy-features") => void;
  policyEnabled: boolean; setPolicyEnabled: (value: boolean) => void;
  sourceLint: boolean; setSourceLint: (value: boolean) => void;
  legacyFeatures: boolean | undefined; featureLayered: boolean;
  blueprintFor: (value: PackageContract["kind"]) => ReturnType<typeof renderPackageBlueprint>;
  setCapabilities: (value: readonly PackageCapability[]) => void;
  setEntries: (value: PackageContract["entries"] | undefined) => void;
  setError: (value: string | null) => void;
  roleHint: string; distributionHint: string;
}): ReactElement {
  return <>
      {<label className={styles.field}>Package name<input aria-label="Package name" required value={name} onChange={(event) => setName(event.target.value)} /><small>The name other workspaces use when importing this package.</small></label>}
      {<label className={styles.field}>Package responsibility<select aria-label="Package responsibility" aria-describedby={roleHint} value={kind} onChange={(event) => {
        const next = event.target.value as PackageContract["kind"] | "";
        try {
          const blueprint = next && next !== value.contract?.kind ? blueprintFor(next) : value;
          setCapabilities(blueprint.capabilities);
          setEntries(blueprint.contract?.entries);
          setKind(next);
          setError(null);
        } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
      }}>{!value.contract && <option value="">Choose a responsibility…</option>}{repositoryPackageKinds().map((entry) => <option key={entry} value={entry}>{packageResponsibilities[entry].label}</option>)}</select>
        <small id={roleHint}>{kind ? packageResponsibilities[kind].description : "Choose how other workspaces will use this package."}</small>
      </label>}
      {kind && <label className={styles.field}>Distribution<select aria-label="Distribution" aria-describedby={distributionHint} value={distribution} onChange={(event) => setDistribution(event.target.value as PackageContract["distribution"])}>
        <option value="publishable">Built package</option><option value="source">Private source package</option>
      </select><small id={distributionHint}>{distribution === "publishable" ? "Consumers import the compiled files from dist/." : "Workspaces import TypeScript directly from src/."}</small></label>}
      {<label className={styles.field}>Package architecture layout<select aria-label="Package architecture layout" value={packageLayout}
        onChange={(event) => {
          setPackageLayout(event.target.value as typeof packageLayout);
          if (event.target.value === "feature-layered") setPolicyEnabled(true);
        }}>
        {legacyFeatures && <option value="legacy-features">Layered with feature templates (legacy)</option>}
        <option value="flat">Flat</option><option value="layered">Layered</option><option value="feature-layered">Feature layered</option><option value="auto">Automatic</option>
      </select><small>{packageLayout === "flat" ? "Organize files without enforced layer boundaries."
        : featureLayered ? "Each feature has its own layers. Other features import its index.ts or another declared public entry."
        : packageLayout === "layered" ? "One set of layers serves the whole package."
        : "Detect layers from the directories present in the repository."}</small></label>}
      {<label className={styles.check}><input type="checkbox" aria-label="Enable package policy" checked={policyEnabled}
        onChange={(event) => setPolicyEnabled(event.target.checked)} />Enable package policy</label>}
      {<label className={styles.check}><input type="checkbox" aria-label="Lint package sources" checked={sourceLint}
        onChange={(event) => setSourceLint(event.target.checked)} />Lint package sources</label>}
  </>;
}

export function RepositoryPackageEditor({ value, section, onSave }: RepositoryPackageEditorProps): ReactElement {
  const roleHint = useId();
  const distributionHint = useId();
  const [name, setName] = useState(value.name);
  const [kind, setKind] = useState<PackageContract["kind"] | "">(value.contract?.kind ?? "");
  const [distribution, setDistribution] = useState<PackageContract["distribution"]>(value.contract?.distribution ?? "publishable");
  const [entries, setEntries] = useState(value.contract?.entries);
  const [capabilities, setCapabilities] = useState(value.capabilities);
  const [dependencies, setDependencies] = useState(value.policy.allowedDependencies?.join(", ") ?? "");
  const [unrestricted, setUnrestricted] = useState(value.policy.allowedDependencies === null);
  const [policyEnabled, setPolicyEnabled] = useState(value.policy.enabled);
  const [sourceLint, setSourceLint] = useState(value.policy.sourceLint ?? value.policy.enabled);
  const legacyFeatures = value.policy.layout === "layered" && Boolean(value.policy.features || packageFeatureRoot(value.policy.layers) !== null);
  const initialLayout = legacyFeatures ? "legacy-features" : value.policy.layout;
  const [packageLayout, setPackageLayout] = useState<RepositoryPackage["policy"]["layout"] | "legacy-features">(initialLayout);
  const savedFeatures = value.policy.features ?? {};
  const [featureNames, setFeatureNames] = useState(Object.keys(savedFeatures).join(", "));
  const [features, setFeatures] = useState(savedFeatures);
  const names = featureNames.split(",").map((item) => item.trim()).filter(Boolean);
  const featureLayered = packageLayout === "feature-layered" || packageLayout === "legacy-features";
  const [entryText, setEntryText] = useState<Record<string, string>>({});
  const publicEntries = (id: string) => (entryText[id] ?? savedFeatures[id]?.publicEntries?.join(", ") ?? "")
    .split(",").map((entry) => entry.trim()).filter(Boolean);
  const featureList = [...new Set(names)];
  const [portsAndAdapters, setPortsAndAdapters] = useState(value.policy.portsAndAdapters ?? false);
  const [portsAndAdaptersLayout, setPortsAndAdaptersLayout] = useState<"flat" | "directional" | null>(value.policy.portsAndAdaptersLayout ?? null);
  const [error, setError] = useState<string | null>(null);
  const changingKind = Boolean(kind && kind !== value.contract?.kind);
  const portsEligible = policyEnabled && packageLayout === "layered";
  const featuresDirty = featureLayered && (featureList.length !== names.length || names.length !== Object.keys(savedFeatures).length ||
    featureList.some((id) => !Object.hasOwn(savedFeatures, id) ||
      (features[id]?.portsAndAdaptersLayout ?? null) !== savedFeatures[id]?.portsAndAdaptersLayout ||
      publicEntries(id).join(", ") !== (savedFeatures[id]?.publicEntries ?? []).join(", ")));
  const portsDirty = portsEligible && (portsAndAdapters !== (value.policy.portsAndAdapters ?? false) ||
    portsAndAdaptersLayout !== (value.policy.portsAndAdaptersLayout ?? null));
  const projectDirty = name !== value.name || changingKind || distribution !== (value.contract?.distribution ?? "publishable") ||
    policyEnabled !== value.policy.enabled || sourceLint !== (value.policy.sourceLint ?? value.policy.enabled) || packageLayout !== initialLayout || featuresDirty || portsDirty;
  const allowed = dependencies.split(",").map((entry) => entry.trim()).filter(Boolean);
  const dependenciesDirty = capabilities.length !== value.capabilities.length || capabilities.some((id) => !value.capabilities.includes(id)) ||
    unrestricted !== (value.policy.allowedDependencies === null) || (!unrestricted && allowed.join(",") !== value.policy.allowedDependencies?.join(","));
  const blueprintFor = (blueprint: PackageContract["kind"]) => renderPackageBlueprint({ name, blueprint, distribution, examples: false });
  const save = (event: FormEvent): void => {
    event.preventDefault();
    try {
      const blueprint = section === "project" && changingKind && kind ? blueprintFor(kind) : null;
      if (section === "project" && featureLayered && (!policyEnabled || (!names.length && (packageLayout !== "legacy-features" || value.policy.features)))) {
        setError("Enable package policy and enter at least one feature name.");
        return;
      }
      if (section === "project" && featureLayered && featureList.length !== names.length) {
        setError("Each package feature needs a unique name.");
        return;
      }
      const nextPolicy = { ...value.policy };
      if (featureLayered && names.length) {
        nextPolicy.features = Object.fromEntries(names.map((id) => {
          const layout = features[id]?.portsAndAdaptersLayout ?? null;
          const additional = publicEntries(id);
          return [id, { portsAndAdapters: layout !== null, portsAndAdaptersLayout: layout,
            ...(savedFeatures[id]?.portable ? { portable: savedFeatures[id].portable } : {}),
            ...(packageLayout === "feature-layered" && additional.length ? { publicEntries: additional } : {}) }];
        }));
      } else delete nextPolicy.features;
      const issue = onSave(section === "project" ? { ...value, name,
        ...(blueprint ? { capabilities: blueprint.capabilities, contract: blueprint.contract } : value.contract ? { contract: { ...value.contract, distribution } } : {}),
        policy: { ...nextPolicy,
          enabled: policyEnabled, sourceLint, layout: packageLayout === "legacy-features" ? "layered" : packageLayout,
          layers: featureLayered === (initialLayout === "feature-layered" || initialLayout === "legacy-features") ? value.policy.layers : packageLayerDefaults(featureLayered),
          ...(blueprint ? { sourceEntrypoints: blueprint.policy.sourceEntrypoints } : {}),
          portsAndAdapters: portsEligible && portsAndAdapters,
          portsAndAdaptersLayout: portsEligible && portsAndAdapters ? portsAndAdaptersLayout ?? "flat" : null } }
        : { ...value, capabilities, policy: { ...value.policy, allowedDependencies: unrestricted ? null : allowed } });
      setError(issue || null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <section aria-label={section === "project" ? "Package project settings" : "Package dependency settings"}>
    <form className={styles.section} onSubmit={save} onChange={() => setError(null)}>
      {section === "project" && <PackageProjectFields value={value} name={name} setName={setName} kind={kind} setKind={setKind}
        distribution={distribution} setDistribution={setDistribution} packageLayout={packageLayout} setPackageLayout={setPackageLayout}
        policyEnabled={policyEnabled} setPolicyEnabled={setPolicyEnabled} sourceLint={sourceLint} setSourceLint={setSourceLint}
        legacyFeatures={legacyFeatures} featureLayered={featureLayered} blueprintFor={blueprintFor} setCapabilities={setCapabilities}
        setEntries={setEntries} setError={setError} roleHint={roleHint} distributionHint={distributionHint} />}
      {section === "project" && <PackageArchitectureFields featureLayered={featureLayered} packageLayout={packageLayout} featureNames={featureNames}
        setFeatureNames={setFeatureNames} featureList={featureList} features={features} setFeatures={setFeatures} savedFeatures={savedFeatures}
        entryText={entryText} setEntryText={setEntryText} portsEligible={portsEligible} portsAndAdapters={portsAndAdapters}
        setPortsAndAdapters={setPortsAndAdapters} portsAndAdaptersLayout={portsAndAdaptersLayout} setPortsAndAdaptersLayout={setPortsAndAdaptersLayout} />}
      {section === "project" && <PackagePublicEntries changingKind={changingKind} entries={entries} name={name} />}
      {section === "dependencies" && <PackageDependencyFields value={value} capabilities={capabilities} setCapabilities={setCapabilities}
        unrestricted={unrestricted} setUnrestricted={setUnrestricted} dependencies={dependencies} setDependencies={setDependencies} />}
      <button className={styles.save} type="submit" disabled={!(section === "project" ? projectDirty : dependenciesDirty)}>{section === "project" ? "Save package" : "Save dependencies and runtimes"}</button>
      {error && <p role="alert" className={styles.problem}>{error}</p>}
    </form>
  </section>;
}
