import { normalizePackageTesting, resolvePackageTesting } from "@monoatlas/analyzer/architecture";
import { useState, type FormEvent, type ReactElement } from "react";

import type { RepositoryEditorActions } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-designer.module.css";
import { TestingListField } from "@explorer/features/seed-design/ui/components/repository/testing-list-field.js";
import listStyles from "@explorer/features/seed-design/ui/components/repository/testing-tooling.module.css";

import type { PackageTestingOptions, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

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

  return <section className={listStyles.packageForm} aria-label={`Package test settings ${packagePath}`}>
    <p className={styles.note}>Settings for <code>{packagePath}</code>. Choose the source and test roots, runtime, and coverage provider.</p>
    {!packageRoot && <p className={styles.note}>Set the packages directory in repository tooling to enable package Vitest settings.</p>}
    {entry ? <form className={styles.stack} onSubmit={saveEntry}>
      <PackageTestingFields value={entry} onChange={setEntry} />
      <div className={styles.line}><button className={styles.save} type="submit">Save package test settings</button><button type="button" onClick={() => configured ? save(null) : setEntry(null)}>{configured ? "Remove package test settings" : "Cancel"}</button></div>
    </form> : <button className={styles.save} type="button" onClick={enable} disabled={!packageRoot}>Configure package tests</button>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

function PackageTestingFields({ value, onChange }: { value: PackageTesting; onChange: (value: PackageTesting) => void }): ReactElement {
  return <>
    <label className={styles.field}>Source root<input aria-label="Source root" value={value.source} onChange={(event) => onChange({ ...value, source: event.target.value })} /><small>Folder containing the package code.</small></label>
    <label className={styles.field}>Test root<input aria-label="Test root" value={value.tests} onChange={(event) => onChange({ ...value, tests: event.target.value })} /><small>Folder containing the corresponding tests.</small></label>
    <label className={styles.field}>Test environment<select aria-label="Test environment" value={value.environment} onChange={(event) => onChange({ ...value, environment: event.target.value as PackageTesting["environment"] })}><option value="node">Node.js</option><option value="jsdom">jsdom</option></select><small>Use Node.js for logic or jsdom for code that needs a browser page.</small></label>
    <label className={styles.field}>Coverage<select aria-label="Coverage" value={value.coverage} onChange={(event) => onChange({ ...value, coverage: event.target.value as PackageTesting["coverage"] })}><option value="v8">V8 coverage</option><option value="none">Disabled</option></select><small>V8 reports which parts of the code your tests exercise.</small></label>
  </>;
}

type SaveTooling = (update: (current: RepositoryTestingSettings) => RepositoryTestingSettings) => void;
type DiscoverySection = "patterns" | "roots" | "packages";

export function TestingTooling({ config, onEdit }: { config: RepositoryModelConfig; onEdit: RepositoryEditorActions["edit"] }): ReactElement {
  const tooling = config.tooling as RepositoryToolingConfig;
  const testing = tooling.testing;
  const [activeSection, setActiveSection] = useState<DiscoverySection>("patterns");
  const [notice, setNotice] = useState<string | null>(null);
  const save: SaveTooling = (update) => {
    const problem = onEdit((current) => ({ ...current, tooling: {
      ...current.tooling, testing: update((current.tooling as RepositoryToolingConfig).testing),
    } }));
    setNotice(problem ?? "Test tooling saved.");
  };
  const sections: { id: DiscoverySection; label: string; title: string; count: number }[] = [
    { id: "patterns", label: "Discovery", title: "Discovery patterns", count: testing.filePatterns.length + testing.externalPatterns.length + testing.supportPatterns.length },
    { id: "roots", label: "Roots", title: "Additional test roots", count: testing.roots.length },
    { id: "packages", label: "Packages", title: "Package test settings", count: testing.packages?.length ?? 0 },
  ];

  return <div className={listStyles.tooling}>
    <nav className={listStyles.navigation} aria-label="Repository test settings">
      {sections.map((section) => <button key={section.id} type="button" className={listStyles.navigationItem}
        aria-pressed={activeSection === section.id} aria-label={section.title}
        onClick={() => { setActiveSection(section.id); setNotice(null); }}>
        <span>{section.label}</span><span className={listStyles.count}>{section.count}</span>
      </button>)}
    </nav>
    <div className={listStyles.editor}>
      {activeSection === "patterns" && <PatternSettings key={JSON.stringify([testing.filePatterns, testing.externalPatterns, testing.supportPatterns])} testing={testing} save={save} />}
      {activeSection === "roots" && <AdditionalRoots key={JSON.stringify(testing.roots)} testing={testing} save={save} />}
      {activeSection === "packages" && <PackageSettingsList key={JSON.stringify(testing.packages)} testing={testing}
        packageRoot={tooling.paths.packages} save={save} setNotice={setNotice} />}
      {notice && <p className={listStyles.notice} role="status" data-error={notice !== "Test tooling saved."}>{notice}</p>}
    </div>
  </div>;
}

function PatternSettings({ testing, save }: { testing: RepositoryTestingSettings; save: SaveTooling }): ReactElement {
  const [filePatterns, setFilePatterns] = useState(testing.filePatterns);
  const [externalPatterns, setExternalPatterns] = useState(testing.externalPatterns);
  const [supportPatterns, setSupportPatterns] = useState(testing.supportPatterns);

  const savePatterns = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    save((current) => ({ ...current, filePatterns: filePatterns.map((entry) => entry.trim()).filter(Boolean),
      externalPatterns: externalPatterns.map((entry) => entry.trim()).filter(Boolean),
      supportPatterns: supportPatterns.map((entry) => entry.trim()).filter(Boolean) }));
  };

  return <section className={listStyles.section} aria-label="Repository test discovery">
    <header className={listStyles.sectionHeader}><h2>Discovery patterns</h2>
      <p>Use * for part of a name and ** for nested folders. These patterns help MonoAtlas find files across the project.</p></header>
    <form className={listStyles.form} onSubmit={savePatterns}>
      <details className={listStyles.patternGroup}>
        <summary className={listStyles.patternSummary}><span><strong>Test files</strong><small>Unit and workspace test files</small></span><span className={listStyles.patternCount}>{filePatterns.length}</span></summary>
        <TestingListField label="Test file patterns" value={filePatterns} onChange={setFilePatterns} placeholder="**/tests/**/*.test.ts" />
      </details>
      <details className={listStyles.patternGroup}>
        <summary className={listStyles.patternSummary}><span><strong>Integration and E2E</strong><small>Cross module and browser tests</small></span><span className={listStyles.patternCount}>{externalPatterns.length}</span></summary>
        <TestingListField label="Integration and E2E patterns" value={externalPatterns} onChange={setExternalPatterns} placeholder="**/integration/**/*.test.ts" />
      </details>
      <details className={listStyles.patternGroup}>
        <summary className={listStyles.patternSummary}><span><strong>Fixtures and support</strong><small>Fixtures, mocks, and shared helpers</small></span><span className={listStyles.patternCount}>{supportPatterns.length}</span></summary>
        <TestingListField label="Fixture, mock, and support patterns" value={supportPatterns} onChange={setSupportPatterns} placeholder="**/{fixtures,mocks}/**/*" />
      </details>
      <button className={listStyles.primaryAction} type="submit">Save patterns</button>
    </form>
  </section>;
}

function AdditionalRoots({ testing, save }: { testing: RepositoryTestingSettings; save: SaveTooling }): ReactElement {
  const [roots, setRoots] = useState(testing.roots.map((root) => ({ ...root })));
  const [rootPath, setRootPath] = useState("");
  const [rootOwnership, setRootOwnership] = useState<TestingRoot["ownership"]>("external");

  const saveRoots = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const next = rootPath.trim() ? [...roots, { path: rootPath.trim(), ownership: rootOwnership }] : roots;
    save((current) => ({ ...current, roots: next }));
  };

  const addRoot = (): void => {
    if (!rootPath.trim()) return;
    setRoots((current) => [...current, { path: rootPath.trim(), ownership: rootOwnership }]);
    setRootPath("");
  };

  return <section className={listStyles.section} aria-label="Additional test roots">
    <header className={listStyles.sectionHeader}><h2>Additional test roots</h2>
      <p>Add a folder outside the usual test locations. Choose Mirrored if it follows the source layout, or External for a separate test area.</p></header>
    {roots.length > 0 && <ul className={listStyles.rootList}>{roots.map((root, index) => <li className={listStyles.rootRow} key={index}>
      <label className={listStyles.rootPath}>Root path<input aria-label={`Test root path ${index + 1}`} value={root.path}
        onChange={(event) => setRoots((current) => current.map((item, position) => position === index ? { ...item, path: event.target.value } : item))} /></label>
      <label className={listStyles.rootOwnership}>Placement<select aria-label={`Test root placement ${index + 1}`} value={root.ownership}
        onChange={(event) => setRoots((current) => current.map((item, position) => position === index ? { ...item, ownership: event.target.value as TestingRoot["ownership"] } : item))}>
        <option value="mirrored">Mirrored</option><option value="external">External</option></select></label>
      <button type="button" aria-label={`Remove test root ${root.path}`} onClick={() => setRoots((current) => current.filter((_, position) => position !== index))}>Remove</button>
    </li>)}</ul>}
    <form className={listStyles.form} onSubmit={saveRoots}>
      <div className={listStyles.addRoot}>
        <div className={listStyles.rootFields}>
        <label className={listStyles.rootPath}>Repository-relative path<input placeholder="checks/browser" value={rootPath} onChange={(event) => setRootPath(event.target.value)} /></label>
        <label className={listStyles.rootOwnership}>Ownership<select value={rootOwnership} onChange={(event) => setRootOwnership(event.target.value as TestingRoot["ownership"])}><option value="mirrored">Mirrored</option><option value="external">External</option></select></label>
        </div>
        <button className={listStyles.primaryAction} type="button" onClick={addRoot} disabled={!rootPath.trim()}>Add root</button>
      </div>
      <button className={listStyles.primaryAction} type="submit">Save test roots</button>
    </form>
  </section>;
}

function PackageSettingsList({ testing, save, packageRoot, setNotice }: { testing: RepositoryTestingSettings; save: SaveTooling; packageRoot: string | null; setNotice: (notice: string | null) => void }): ReactElement {
  const [packages, setPackages] = useState(testing.packages?.map((entry) => ({ ...entry })) ?? []);
  const [packagePath, setPackagePath] = useState("");

  const addPackage = (): void => {
    if (!packagePath.trim()) return;
    if (packages.some((item) => item.path === packagePath.trim())) {
      setNotice("This package already has test settings. Edit its existing entry above.");
      return;
    }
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
    if (packagePath.trim()) {
      setNotice("Add the package to review its settings before saving, or clear the path.");
      return;
    }
    save((current) => {
      for (const entry of packages) resolvePackageTesting({ packages: packageRoot }, entry);
      return { ...current, packages: packages.length ? packages : null };
    });
  };

  return <section className={listStyles.section} aria-label="Package test settings">
    <header className={listStyles.sectionHeader}><h2>Package test settings</h2>
      <p>Set up Vitest for packages that need their own folders, environment or coverage. Package paths start at <code>{packageRoot ?? "paths.packages"}</code>.</p></header>
    <form className={listStyles.form} onSubmit={savePackages}>
      {packages.map((entry, index) => <article className={listStyles.packageCard} key={index}>
        <div className={listStyles.packageCardHeader}><div><strong>{entry.path}</strong><span>{entry.environment === "node" ? "Node.js" : "jsdom"} · {entry.coverage === "none" ? "Coverage off" : "V8 coverage"}</span></div>
          <button type="button" aria-label={`Remove package test settings for ${entry.path}`} onClick={() => setPackages((current) => current.filter((_, position) => position !== index))}>Remove</button></div>
        <label className={listStyles.packagePath}>Package path<input value={entry.path} onChange={(event) => setPackages((current) => current.map((item, position) => position === index ? { ...item, path: event.target.value } : item))} /></label>
        <PackageTestingFields value={entry} onChange={(value) => setPackages((current) => current.map((item, position) => position === index ? value : item))} />
      </article>)}
      <div className={listStyles.addRoot}>
        <label className={listStyles.packagePath}>New package path<input placeholder={packageRoot + "/core"} value={packagePath} disabled={!packageRoot} onChange={(event) => setPackagePath(event.target.value)} /><small>{packageRoot ? `Under ${packageRoot}` : "Set paths.packages before adding package tests."}</small></label>
        <button className={listStyles.secondaryAction} type="button" disabled={!packageRoot || !packagePath.trim()} onClick={addPackage}>Add package</button>
      </div>
      <button className={listStyles.primaryAction} type="submit">Save package settings</button>
    </form>
  </section>;
}
