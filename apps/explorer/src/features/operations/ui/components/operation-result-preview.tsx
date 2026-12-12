import { ChevronRightIcon } from "@radix-ui/react-icons";
import { useMemo, useState, type ReactElement } from "react";

import styles from "@explorer/features/operations/ui/components/operation-result-preview.module.css";

type JsonValue = null | boolean | number | string | JsonObject | JsonValue[];
interface JsonObject { [key: string]: JsonValue }
type JsonContainer = JsonObject | JsonValue[];
const pageSize = 25;

function isContainer(value: unknown): value is JsonContainer {
  return value !== null && typeof value === "object";
}

function describeValue(value: JsonValue): string {
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? "item" : "items"}`;
  if (!isContainer(value)) return String(value);
  for (const key of ["summary", "message", "label", "path", "name", "id", "status"]) {
    if (typeof value[key] === "string" && value[key]) return value[key];
  }
  return `${Object.keys(value).length} fields`;
}

function valueAt(root: JsonContainer, path: readonly string[]): JsonContainer {
  let value: JsonValue = root;
  for (const part of path) {
    if (!isContainer(value)) return root;
    value = Array.isArray(value) ? value[Number(part)] : value[part];
  }
  return isContainer(value) ? value : root;
}

function ResultFields({ result }: { result: JsonContainer }): ReactElement {
  const [path, setPath] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState("");
  const value = valueAt(result, path);
  const fields = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return Object.entries<JsonValue>(value).filter(([key, item]) =>
      !term || key.toLowerCase().includes(term) || describeValue(item).toLowerCase().includes(term));
  }, [value, filter]);
  const start = page * pageSize;
  const open = (next: string[]): void => {
    setPath(next);
    setFilter("");
    setPage(0);
  };
  return <section className={styles.result} aria-label="Structured result">
    <div className={styles.tools}>
      <nav className={styles.path} aria-label="Result path">
        {["Result", ...path].map((part, depth) => <span key={depth}>
          {depth > 0 && <ChevronRightIcon aria-hidden="true" />}
          {depth === path.length ? <strong>{part}</strong> : <button type="button" onClick={() => open(path.slice(0, depth))}>{part}</button>}
        </span>)}
      </nav>
      <input type="search" aria-label="Filter result fields" placeholder="Filter fields…" value={filter}
        onChange={(event) => { setFilter(event.target.value); setPage(0); }} />
    </div>
    <dl className={styles.fields}>{fields.slice(start, start + pageSize).map(([key, item]) =>
      <div key={key}><dt>{key}</dt><dd>{isContainer(item)
        ? <button type="button" aria-label={`Open result field ${key}`} onClick={() => open([...path, key])}>
          <span>{describeValue(item)}</span><ChevronRightIcon aria-hidden="true" />
        </button>
        : <span>{String(item)}</span>}</dd></div>)}</dl>
    {fields.length === 0 && <p className={styles.empty}>{filter ? "No fields match this filter." : "This collection is empty."}</p>}
    {fields.length > pageSize && <div className={styles.pager}>
      <span>{start + 1}–{Math.min(start + pageSize, fields.length)} of {fields.length}</span>
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous fields</button>
      <button type="button" disabled={start + pageSize >= fields.length} onClick={() => setPage(page + 1)}>Next fields</button>
    </div>}
  </section>;
}

export function OperationResultPreview({ stdout, truncated }: { stdout: string; truncated: boolean }): ReactElement | null {
  const result = useMemo(() => {
    const first = stdout.trimStart()[0];
    if (truncated || (first !== "{" && first !== "[")) return null;
    try {
      const parsed: unknown = JSON.parse(stdout);
      return isContainer(parsed) ? parsed : null;
    } catch { return null; }
  }, [stdout, truncated]);
  return result ? <ResultFields key={stdout} result={result} /> : null;
}
