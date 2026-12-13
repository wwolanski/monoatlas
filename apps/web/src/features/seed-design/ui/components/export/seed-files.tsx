import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { structureIconName, structureIconTarget } from "@web/shared/ui/architecture/model/structure-icon-registry.js";
import { StructureIcon } from "@web/shared/ui/components/architecture/structure-icon.js";
import { SearchField } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/export/seed-dialog.module.css";
import { seedFileScope } from "@web/features/seed-design/ui/model/seed-file-scope.js";

import type { RepositorySeedProject } from "@monoatlas/analyzer/architecture";

export function SeedFiles({ project, activeRoot, initialPath }: { project: RepositorySeedProject; activeRoot?: string; initialPath: string }): ReactElement {
  const { roots, scopeForPath } = seedFileScope(project.config);
  const [scope, setScope] = useState(() => project.entries.some(({ path, kind }) => path === initialPath && kind === "file")
    ? scopeForPath(initialPath) : activeRoot ?? "");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState(initialPath);
  const query = search.trim().toLowerCase();
  const root = useRef<HTMLDivElement>(null);
  const generated = project.entries.filter(({ kind }) => kind === "file");
  const files = generated.filter(({ path }) => {
    return path.toLowerCase().includes(query) && (!scope || scopeForPath(path) === scope);
  }).sort((a, b) => a.path.localeCompare(b.path));
  const selected = files.find(({ path }) => path === selection) ?? files.find(({ path }) => path.startsWith(selection + "/")) ?? files[0];
  useLayoutEffect(() => {
    const list = root.current;
    const active = list?.querySelector("input:checked")?.parentElement;
    if (!active || !list) return;
    const offset = active.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0 || offset + active.offsetHeight > list.clientHeight) {
      list.scrollTop += offset - (list.clientHeight - active.offsetHeight) / 2;
    }
  }, [selected?.path, query, scope]);
  return <section aria-labelledby="seed-files-title">
    <div className={styles.row}><h3 id="seed-files-title">Generated files</h3><span role="status">Showing {files.length} of {generated.length} files</span></div>
    <div className={styles.filters}>
      <select aria-label="Files in workspace" value={scope} onChange={(event) => setScope(event.target.value)}>
        <option value="">Entire repository</option><option value="@root">Repository files</option>
        {[...roots].sort().map((root) => <option value={root} key={root}>{root}/</option>)}
      </select>
      <SearchField label="Filter generated files" placeholder="Filter by filename or path…" value={search} onChange={setSearch} />
    </div>
    {selected ? <div className={styles.browser}>
      <div ref={root} role="radiogroup" aria-label="Generated files" className={styles.files}>{files.map(({ path, contentKind }) => {
        const target = structureIconTarget({ kind: "file", path, role: "file" });
        const lastSlash = path.lastIndexOf("/");
        const contentKindClass = contentKind === "base" ? styles.fileKindBase
          : contentKind === "starter" ? styles.fileKindStarter : styles.fileKindExample;
        return <label key={path} title={path} className={styles.file}>
          <input type="radio" name="seed-preview-file" aria-label={path} checked={selected.path === path} onChange={() => setSelection(path)} />
          <StructureIcon target={target} size={17} name={structureIconName(target)} /><span><strong>{path.slice(lastSlash + 1)}</strong><small>{lastSlash < 0 ? "." : path.slice(0, lastSlash)}</small></span>
          {contentKind && contentKind !== "structural" && <span className={`${styles.fileKindBadge} ${contentKindClass}`} data-testid="seed-file-kind" data-content-kind={contentKind} aria-label={`${contentKind} file`}>{contentKind}</span>}
        </label>;
      })}</div>
      <div className={styles.content} data-testid="seed-content-preview"><div title={selected.path}>{selected.path}</div>
        <pre key={selected.path} tabIndex={0} aria-label={`Contents of ${selected.path}`}><code>{selected.content}</code></pre>
      </div>
    </div> : <div className={styles.empty}>No files match this selection.
      <button type="button" onClick={() => { setSearch(""); setScope(""); }}>Show all generated files</button>
    </div>}
  </section>;
}
