import { FileCode2 } from "lucide-react";
import { useState, type ReactElement } from "react";

import { SearchField } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/export/seed-dialog.module.css";

import type { RepositorySeedProject } from "@monoatlas/analyzer/architecture";

export function SeedFiles({ project, activeRoot, initialPath }: { project: RepositorySeedProject; activeRoot?: string; initialPath: string }): ReactElement {
  const roots = Object.values(project.config.workspaces).map(({ root }) => root).sort((a, b) => b.length - a.length);
  const ownerOfFile = (path: string): string => roots.find((root) => root === "." || path.startsWith(root + "/")) ?? "@root";
  const [scope, setScope] = useState(() => project.entries.some(({ path, kind }) => path === initialPath && kind === "file")
    ? ownerOfFile(initialPath) : activeRoot ?? "");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState(initialPath);
  const query = search.trim().toLowerCase();
  const files = project.entries.filter(({ kind, path }) => {
    return kind === "file" && path.toLowerCase().includes(query) && (!scope || ownerOfFile(path) === scope);
  }).sort((a, b) => a.path.localeCompare(b.path));
  const selected = files.find(({ path }) => path === selection) ?? files.find(({ path }) => path.startsWith(selection + "/")) ?? files[0];
  return <section aria-labelledby="seed-files-title">
    <div className={styles.row}><h3 id="seed-files-title">Generated files</h3><span role="status">{files.length} {files.length === 1 ? "file" : "files"}</span></div>
    <div className={styles.filters}>
      <select aria-label="Files in workspace" value={scope} onChange={(event) => setScope(event.target.value)}>
        <option value="">Entire repository</option><option value="@root">Repository files</option>
        {[...roots].sort().map((root) => <option value={root} key={root}>{root}/</option>)}
      </select>
      <SearchField label="Filter generated files" placeholder="Filter by filename or path…" value={search} onChange={setSearch} />
    </div>
    {selected ? <div className={styles.browser}>
      <div role="radiogroup" aria-label="Generated files" className={styles.files}>{files.map(({ path, contentKind }) => {
        const lastSlash = path.lastIndexOf("/");
        const contentKindClass = contentKind === "base" ? styles.fileKindBase
          : contentKind === "starter" ? styles.fileKindStarter : styles.fileKindExample;
        return <label key={path} className={styles.file}>
          <input type="radio" name="seed-preview-file" aria-label={path} checked={selected.path === path} onChange={() => setSelection(path)} />
          <FileCode2 size={15} aria-hidden="true" /><span><strong>{path.slice(lastSlash + 1)}</strong><small>{lastSlash < 0 ? "." : path.slice(0, lastSlash)}</small></span>
          {contentKind && contentKind !== "structural" && <span className={`${styles.fileKindBadge} ${contentKindClass}`} data-testid="seed-file-kind" data-content-kind={contentKind} aria-label={`${contentKind} file`}>{contentKind}</span>}
        </label>;
      })}</div>
      <div className={styles.content} data-testid="seed-content-preview"><div title={selected.path}>{selected.path}</div>
        <pre tabIndex={0} aria-label={`Contents of ${selected.path}`}><code>{selected.content}</code></pre>
      </div>
    </div> : <p className={styles.empty}>No files match this selection.</p>}
  </section>;
}
