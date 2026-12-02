import { normalizePackageTesting, resolvePackageTesting } from "@repoatlas/analyzer/architecture";
import { useState, type FormEvent, type ReactElement } from "react";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { PackageTestingOptions, RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

type TestingRoot = { path: string; ownership: "mirrored" | "external" };
type PackageTesting = Required<PackageTestingOptions>;
interface RepositoryTestingSettings {
  roots: TestingRoot[];
  filePatterns: string[];
  externalPatterns: string[];
  supportPatterns: string[];
  packages: PackageTesting[] | null;
  [key: string]: unknown;
}
interface RepositoryToolingConfig { paths: { packages: string | null }; testing: RepositoryTestingSettings; [key: string]: unknown }

function lines(value: string): string[] {
  return value.split("\n").map((entry) => entry.trim()).filter(Boolean);
}

function PatternField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }): ReactElement {
  return <label className={styles.field}>{label}<textarea rows={3} spellCheck={false} value={value} onChange={(event) => onChange(event.target.value)} /><small>One repository-relative glob per line.</small></label>;
}

export function PackageTestingSettings(props: {
  config: RepositoryModelConfig;
  packagePath: string;
  onEdit: RepositoryEditorActions["edit"];
}): ReactElement {
  const tooling = props.config.tooling as RepositoryToolingConfig;
  const configured = tooling.testing.packages?.find((entry) => entry.path === props.packagePath) ?? null;
  return <PackageTestingSettingsForm key={JSON.stringify(configured)} {...props} configured={configured} />;
}

function PackageTestingSettingsForm({ config, packagePath, onEdit, configured }: {
  config: RepositoryModelConfig;
  packagePath: string;
  onEdit: RepositoryEditorActions["edit"];
  configured: PackageTesting | null;
}): ReactElement {
  const tooling = config.tooling as RepositoryToolingConfig;
  const packageRoot = tooling.paths.packages;
  const [entry, setEntry] = useState<PackageTesting | null>(configured ? { ...configured } : null);
  const [notice, setNotice] = useState<string | null>(null);

  const save = (next: PackageTesting | null): void => {
    const problem = onEdit((current) => {
      const currentTooling = current.tooling as RepositoryToolingConfig;
      const packages = currentTooling.testing.packages ?? [];
      if (next) resolvePackageTesting(currentTooling.paths, next);
      const updated = packages.flatMap((item) => item.path === packagePath ? (next ? [next] : []) : [item]);
      if (next && !packages.some((item) => item.path === packagePath)) updated.push(next);
      return { ...current, tooling: { ...currentTooling, testing: {
        ...currentTooling.testing, packages: updated.length ? updated : null,
      } } };
    });
    if (!problem) setEntry(next);
    setNotice(problem ?? "Package test settings saved.");
  };

  const enable = (): void => {
    if (!packageRoot || !packagePath.startsWith(`${packageRoot}/`)) {
      setNotice(`Package test settings require a package path below ${packageRoot ?? "the configured packages root"}.`);
      return;
    }
    try {
      setEntry(normalizePackageTesting({ path: packagePath }));
      setNotice(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const saveEntry = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (entry) save(entry);
  };

  return <section className={styles.section} aria-label={`Package test settings ${packagePath}`}>
    <h3>Package test settings</h3>
    <p className={styles.note}>Settings apply to this package at <code>{packagePath}</code>. These Vitest options belong to the repository’s package testing configuration.</p>
    {!packageRoot && <p className={styles.note}>Set the packages directory in repository tooling to enable package Vitest settings.</p>}
    {entry ? <form className={styles.stack} onSubmit={saveEntry}>
      <PackageTestingFields value={entry} onChange={setEntry} />
      <div className={styles.line}><button className={styles.save} type="submit">Save package test settings</button><button type="button" onClick={() => save(null)}>Remove package test settings</button></div>
    </form> : <button className={styles.save} type="button" onClick={enable} disabled={!packageRoot}>Configure package tests</button>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

function PackageTestingFields({ value, onChange }: { value: PackageTesting; onChange: (value: PackageTesting) => void }): ReactElement {
  return <>
    <label className={styles.field}>Source root<input value={value.source} onChange={(event) => onChange({ ...value, source: event.target.value })} /></label>
    <label className={styles.field}>Test root<input value={value.tests} onChange={(event) => onChange({ ...value, tests: event.target.value })} /></label>
    <label className={styles.field}>Test environment<select value={value.environment} onChange={(event) => onChange({ ...value, environment: event.target.value as PackageTesting["environment"] })}><option value="node">Node.js</option><option value="jsdom">jsdom</option></select></label>
    <label className={styles.field}>Coverage<select value={value.coverage} onChange={(event) => onChange({ ...value, coverage: event.target.value as PackageTesting["coverage"] })}><option value="v8">V8 coverage</option><option value="none">Disabled</option></select></label>
  </>;
}

type SaveTooling = (update: (current: RepositoryTestingSettings) => RepositoryTestingSettings) => void;

export function TestingTooling({ config, onEdit }: { config: RepositoryModelConfig; onEdit: RepositoryEditorActions["edit"] }): ReactElement {
  const tooling = config.tooling as RepositoryToolingConfig;
  const testing = tooling.testing;
  const [notice, setNotice] = useState<string | null>(null);
  const save: SaveTooling = (update) => {
    const problem = onEdit((current) => ({ ...current, tooling: {
      ...current.tooling, testing: update((current.tooling as RepositoryToolingConfig).testing),
    } }));
    setNotice(problem ?? "Test tooling saved.");
  };
  return <div className={styles.editor}>
    <PatternSettings key={JSON.stringify([testing.filePatterns, testing.externalPatterns, testing.supportPatterns])} testing={testing} save={save} />
    <AdditionalRoots key={JSON.stringify(testing.roots)} testing={testing} save={save} />
    <PackageSettingsList key={JSON.stringify(testing.packages)} testing={testing} packageRoot={tooling.paths.packages} save={save} setNotice={setNotice} />
    {notice && <p role="status">{notice}</p>}
  </div>;
}

function PatternSettings({ testing, save }: { testing: RepositoryTestingSettings; save: SaveTooling }): ReactElement {
  const [filePatterns, setFilePatterns] = useState(testing.filePatterns.join("\n"));
  const [externalPatterns, setExternalPatterns] = useState(testing.externalPatterns.join("\n"));
  const [supportPatterns, setSupportPatterns] = useState(testing.supportPatterns.join("\n"));

  const savePatterns = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    save((current) => ({ ...current, filePatterns: lines(filePatterns), externalPatterns: lines(externalPatterns), supportPatterns: lines(supportPatterns) }));
  };

  return <section className={styles.section} aria-label="Repository test discovery">
    <h3>Repository test discovery</h3>
    <p className={styles.note}>These patterns classify JavaScript and TypeScript files during repository analysis. Support patterns cover fixtures, mocks, and test helpers.</p>
    <form className={styles.stack} onSubmit={savePatterns}>
      <PatternField label="Test file patterns" value={filePatterns} onChange={setFilePatterns} />
      <PatternField label="Integration and E2E patterns" value={externalPatterns} onChange={setExternalPatterns} />
      <PatternField label="Fixture, mock, and support patterns" value={supportPatterns} onChange={setSupportPatterns} />
      <button className={styles.save} type="submit">Save discovery patterns</button>
    </form>
  </section>;
}

function AdditionalRoots({ testing, save }: { testing: RepositoryTestingSettings; save: SaveTooling }): ReactElement {
  const [roots, setRoots] = useState(testing.roots.map((root) => ({ ...root })));
  const [rootPath, setRootPath] = useState("");
  const [rootOwnership, setRootOwnership] = useState<TestingRoot["ownership"]>("external");

  const saveRoots = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    save((current) => ({ ...current, roots }));
  };

  const addRoot = (): void => {
    if (!rootPath.trim()) return;
    setRoots((current) => [...current, { path: rootPath.trim(), ownership: rootOwnership }]);
    setRootPath("");
  };

  return <section className={styles.section} aria-label="Additional test roots">
    <h3>Additional test roots</h3>
    <p className={styles.note}>Declared roots outside the standard owner test roots. Package roots are derived from package test settings below.</p>
    <form className={styles.stack} onSubmit={saveRoots}>
      {roots.map((root, index) => <div className={styles.line} key={index}>
        <label className={styles.field}>Repository-relative path<input value={root.path} onChange={(event) => setRoots((current) => current.map((item, position) => position === index ? { ...item, path: event.target.value } : item))} /></label>
        <label className={styles.field}>Ownership<select value={root.ownership} onChange={(event) => setRoots((current) => current.map((item, position) => position === index ? { ...item, ownership: event.target.value as TestingRoot["ownership"] } : item))}><option value="mirrored">Mirrored</option><option value="external">External</option></select></label>
        <button type="button" aria-label={`Remove test root ${root.path}`} onClick={() => setRoots((current) => current.filter((_, position) => position !== index))}>Remove</button>
      </div>)}
      <div className={styles.line}>
        <label className={styles.field}>Repository-relative path<input value={rootPath} onChange={(event) => setRootPath(event.target.value)} /></label>
        <label className={styles.field}>Ownership<select value={rootOwnership} onChange={(event) => setRootOwnership(event.target.value as TestingRoot["ownership"])}><option value="mirrored">Mirrored</option><option value="external">External</option></select></label>
        <button type="button" onClick={addRoot}>Add root</button>
      </div>
      <button className={styles.save} type="submit">Save test roots</button>
    </form>
  </section>;
}

function PackageSettingsList({ testing, save, packageRoot, setNotice }: { testing: RepositoryTestingSettings; save: SaveTooling; packageRoot: string | null; setNotice: (notice: string | null) => void }): ReactElement {
  const [packages, setPackages] = useState(testing.packages?.map((entry) => ({ ...entry })) ?? []);
  const [packagePath, setPackagePath] = useState("");

  const addPackage = (): void => {
    if (!packagePath.trim()) return;
    if (!packageRoot || !packagePath.trim().startsWith(`${packageRoot}/`)) {
      setNotice(`Package test settings must use a package path below ${packageRoot ?? "the configured packages root"}.`);
      return;
    }
    try {
      const normalized = normalizePackageTesting({ path: packagePath.trim() });
      setPackages((current) => [...current, normalized]);
      setPackagePath("");
      setNotice(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const savePackages = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    save((current) => {
      for (const entry of packages) resolvePackageTesting({ packages: packageRoot }, entry);
      return { ...current, packages: packages.length ? packages : null };
    });
  };

  return <section className={styles.section} aria-label="Package test settings">
    <h3>Package test settings</h3>
    <p className={styles.note}>Each package can select its own source root, test root, runtime, and coverage provider. Test paths must remain below the configured packages root.</p>
    <form className={styles.stack} onSubmit={savePackages}>
      {packages.map((entry, index) => <div className={styles.stack} key={index}>
        <div className={styles.line}><strong>{entry.path}</strong><button type="button" aria-label={`Remove package test settings for ${entry.path}`} onClick={() => setPackages((current) => current.filter((_, position) => position !== index))}>Remove</button></div>
        <label className={styles.field}>Package path<input value={entry.path} onChange={(event) => setPackages((current) => current.map((item, position) => position === index ? { ...item, path: event.target.value } : item))} /></label>
        <PackageTestingFields value={entry} onChange={(value) => setPackages((current) => current.map((item, position) => position === index ? value : item))} />
      </div>)}
      <div className={styles.line}><label className={styles.field}>Package path<input value={packagePath} disabled={!packageRoot} onChange={(event) => setPackagePath(event.target.value)} /><small>{packageRoot ? `Use a path below ${packageRoot}.` : "Configure paths.packages before adding package tests."}</small></label><button type="button" disabled={!packageRoot} onClick={addPackage}>Add package settings</button></div>
      <button className={styles.save} type="submit">Save package test settings</button>
    </form>
  </section>;
}
