import { createRepositoryDesign, createRepositorySeedProject, createSystemSeedDesign, createSystemSeedProject, inspectRepositoryModelPath, repositoryModelCatalog } from "@repoatlas/analyzer/architecture";
import { useMemo, useState, type ReactElement, type ReactNode } from "react";

import { addRepositoryApplication, addRepositoryPackage, exportRepositoryJson, repositoryNavigation, repositoryPackageKinds } from "@web/features/seed-design/domain/repository-draft.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";
import { RepositoryOwnerEditor } from "@web/features/seed-design/ui/components/repository/repository-owner-editor.js";
import { useRepositoryDesign } from "@web/features/seed-design/ui/hooks/application-state/use-repository-design.js";

import type { PackageContract, RepositoryApplication, RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

interface RepositoryDesignerProps {
  renderReview: (config: RepositoryModelConfig, baseline: RepositoryModelConfig) => ReactNode;
}

const downloadJson = (value: unknown): string => `data:application/json;charset=utf-8,${encodeURIComponent(`${JSON.stringify(value, null, 2)}\n`)}`;

export function RepositoryDesigner({ renderReview }: RepositoryDesignerProps): ReactElement {
  const state = useRepositoryDesign();
  const { config, reference, error } = state.projection;
  const [selectedPath, setSelectedPath] = useState(".");
  const [search, setSearch] = useState("");
  const [newId, setNewId] = useState("");
  const [newKind, setNewKind] = useState("react-client");
  const [tab, setTab] = useState("design");
  const [path, setPath] = useState(".");
  const [fileSearch, setFileSearch] = useState("");
  const [selectedFile, setSelectedFile] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const navigation = useMemo(() => reference ? repositoryNavigation(reference) : [], [reference]);
  const filtered = useMemo(() => navigation.filter((entry) => `${entry.label} ${entry.path} ${entry.kind}`.toLowerCase().includes(search.toLowerCase())), [navigation, search]);
  const selected = navigation.find((entry) => entry.path === selectedPath) ?? navigation[0];
  const inspection = useMemo(() => {
    if (!config || !selected) return null;
    return inspectRepositoryModelPath(config, selected.path);
  }, [config, selected]);
  const pathInspection = useMemo(() => {
    if (!config) return null;
    try { return { value: inspectRepositoryModelPath(config, path), error: null }; }
    catch (failure) { return { value: null, error: failure instanceof Error ? failure.message : String(failure) }; }
  }, [config, path]);
  const seed = useMemo(() => {
    if (!config || tab !== "seed") return null;
    try { return { project: createRepositorySeedProject(createRepositoryDesign(config)), error: null }; }
    catch (failure) { return { project: null, error: failure instanceof Error ? failure.message : String(failure) }; }
  }, [config, tab]);
  const files = seed?.project?.entries.filter((entry) => entry.kind === "file" && entry.path.toLowerCase().includes(fileSearch.toLowerCase())) ?? [];
  const file = files.find((entry) => entry.path === selectedFile) ?? files[0];
  const packageKinds = repositoryPackageKinds();
  return <div className={styles.designer}>
    <header className={styles.header}>
      <a href="./structure.html">RepoAtlas</a>
      <nav aria-label="Main navigation"><a href="./structure.html?view=repository" aria-current="page">Repository</a><a href="./structure.html">React seed</a><a href="./index.html">Rules</a></nav>
      <span>Design and imported evidence · desktop workspace</span>
    </header>
    <div className={styles.layout}>
      <aside className={styles.sidebar} aria-label="Repository navigation">
        <h1>Repository designer</h1>
        <label className={styles.field}>Search owners and roles<input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <nav aria-label="Repository owners" className={styles.owners} onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
          const current = buttons.indexOf(event.target as HTMLButtonElement);
          if (current < 0) return;
          event.preventDefault();
          const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
          buttons[index]?.focus();
        }}>
          {filtered.slice(0, 200).map((entry) => <button key={entry.path} type="button" title={entry.path} style={{ paddingInlineStart: `${12 + entry.depth * 12}px` }} aria-current={entry.path === selected?.path ? "true" : undefined} onClick={() => { setSelectedPath(entry.path); setPath(entry.path); }}>
            <strong>{entry.label}</strong><small>{entry.kind}</small>
          </button>)}
          {!filtered.length && <p>No owners match this search.</p>}
          {filtered.length > 200 && <p>Showing 200 of {filtered.length} entries. Search to narrow the navigation.</p>}
        </nav>
        <form className={styles.stack} onSubmit={(event) => {
          event.preventDefault();
          if (packageKinds.includes(newKind as PackageContract["kind"])) state.edit((current) => addRepositoryPackage(current, newId, newKind as PackageContract["kind"]));
          else state.edit((current) => addRepositoryApplication(current, newId, newKind as RepositoryApplication["profile"]["id"]));
        }}>
          <h2>Add an owner</h2>
          <label className={styles.field}>New owner ID<input value={newId} onChange={(event) => setNewId(event.target.value)} placeholder="billing" /></label>
          <label className={styles.field}>New owner kind<select aria-label="New owner kind" value={newKind} onChange={(event) => setNewKind(event.target.value)}>
            {Object.entries(repositoryModelCatalog.profiles).map(([id, profile]) => <option key={id} value={id}>{profile.label}</option>)}
            {packageKinds.map((kind) => <option key={kind} value={kind}>{kind} package</option>)}
          </select></label>
          <button disabled={!config || !newId} type="submit">Add owner</button>
        </form>
      </aside>
      <main className={styles.main} aria-label="Repository design workspace">
        <div className={styles.toolbar}>
          <div role="group" aria-label="Repository views">{["design", "seed", "review"].map((view) => <button type="button" key={view} aria-pressed={tab === view} onClick={() => setTab(view)}>{view === "seed" ? "Seed preview" : view === "review" ? "Evidence and graphs" : "Design"}</button>)}</div>
          {config && <a download="repository-design.json" href={downloadJson(JSON.parse(exportRepositoryJson(config)))}>Export repository design</a>}
        </div>
        {(state.notice || importError) && <p role="alert" className={styles.error}>{state.notice ?? importError}</p>}
        {error && <p role="alert" className={styles.error}>Design needs attention: {error} Correct the declarations before exporting or reviewing.</p>}
        <div className={styles.content}>
          {tab === "design" && <>
            <section className={styles.card} aria-label="Design import and configuration">
              <h2>Versioned repository design</h2>
              <p>Import a full design or edit the explicit configuration. Changes stay in this browser session. Analysis: not-run.</p>
              <label className={styles.field}>Import repository design<input type="file" accept=".json,application/json" onChange={(event) => {
                const input = event.target;
                const imported = input.files?.[0];
                if (imported) void imported.text().then((text) => { state.importText(text); setImportError(null); }, (failure: unknown) => setImportError(String(failure))).finally(() => { input.value = ""; });
              }} /></label>
              <button type="button" onClick={() => state.importText(JSON.stringify(createSystemSeedProject(createSystemSeedDesign()).config))}>Load full system example</button>
              <details><summary>Repository configuration JSON</summary><label className={styles.field}>Repository configuration<textarea spellCheck={false} value={state.text} onChange={(event) => state.replaceText(event.target.value)} /></label></details>
            </section>
            {reference && <p>Valid repository model · {reference.applications.length} applications · {reference.packages.length} packages · fingerprint <code>{reference.fingerprint}</code></p>}
            {config && inspection && <RepositoryOwnerEditor key={`${selected?.path}:${reference?.fingerprint}`} config={config} inspection={inspection} onEdit={state.edit} />}
            <section className={styles.card}><h2>Path inspection</h2>
              <label className={styles.field}>Repository inspection path<input value={path} onChange={(event) => setPath(event.target.value)} /></label>
              <p>No filesystem observation. A declared path can still be missing; CLI inspect verifies existence. Ambiguous ownership declarations are rejected by the model validator.</p>
              {pathInspection?.error && <p role="alert">{pathInspection.error}</p>}
              {pathInspection?.value && <pre data-testid="repository-model-inspection">{JSON.stringify(pathInspection.value, null, 2)}</pre>}
            </section>
          </>}
          {tab === "seed" && <section className={styles.stack}>
            <h2>Exact seed projection</h2><p>Export this design and run <code>repoatlas seed --design repository-design.json --dry-run --format json</code> for the same projection. Installation and checks remain explicit steps.</p>
            {seed?.error && <p role="alert">{seed.error}</p>}
            {seed?.project && <><p>Projection fingerprint: <code data-testid="repository-seed-fingerprint">{seed.project.fingerprint}</code> · {seed.project.entries.length} entries</p>
              <a download="repository-seed-preview.json" href={downloadJson(seed.project)}>Export seed preview</a>
              <label className={styles.field}>Search generated files<input value={fileSearch} onChange={(event) => setFileSearch(event.target.value)} /></label>
              <div className={styles.files}><nav aria-label="Generated files">{files.map((entry) => <button type="button" key={entry.path} aria-current={entry.path === file?.path ? "true" : undefined} onClick={() => setSelectedFile(entry.path)}>{entry.path}</button>)}</nav>
                <div><h3>{file?.path ?? "No matching files"}</h3><pre>{file?.content}</pre></div></div>
            </>}
          </section>}
          <div hidden={tab !== "review" || !config}>{renderReview(state.reviewConfig, state.baseline)}</div>
        </div>
      </main>
    </div>
  </div>;
}
