import { ChevronRightIcon } from "@radix-ui/react-icons";
import { useMemo, useState, type ReactElement } from "react";

import styles from "@web/features/operations/ui/components/operation-result-preview.module.css";

type JsonValue = null | boolean | number | string | JsonObject | JsonValue[];
interface JsonObject { [key: string]: JsonValue }
type JsonContainer = JsonObject | JsonValue[];
const pageSize = 25;

function isContainer(value: unknown): value is JsonContainer {
  return value !== null && typeof value === "object";
}

function isRecord(value: unknown): value is JsonObject {
  return isContainer(value) && !Array.isArray(value);
}

function isCompleteAnalysisReport(value: unknown, version: string, fingerprint: string | null | undefined, command: string | undefined): value is JsonObject {
  if (!isRecord(value)) return false;
  const required = ["diagnostics", "errors", "summary", "coverage", "freshness", "command", "status", "ok", "evidenceFingerprint"];
  return value.apiVersion === version
    && required.every((key) => Object.hasOwn(value, key))
    && Array.isArray(value.diagnostics)
    && Array.isArray(value.errors)
    && isRecord(value.summary)
    && (value.coverage === null || isRecord(value.coverage))
    && isRecord(value.freshness)
    && typeof value.command === "string"
    && (command === undefined || value.command === command)
    && typeof value.status === "string"
    && typeof value.ok === "boolean"
    && typeof value.evidenceFingerprint === "string"
    && value.evidenceFingerprint === fingerprint;
}

function selectionSummary(value: JsonValue): string | null {
  if (!isRecord(value) || typeof value.path !== "string" || typeof value.visible !== "boolean" ||
      !(value.tracked === null || typeof value.tracked === "boolean") || typeof value.reason !== "string") return null;
  const tracked = value.tracked === true ? "tracked" : value.tracked === false ? "untracked" : "tracking unknown";
  return `${value.visible ? "Included" : "Excluded"} · ${value.reason} · ${tracked}`;
}

function describeValue(value: JsonValue): string {
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? "item" : "items"}`;
  if (!isContainer(value)) return String(value);
  const selection = selectionSummary(value);
  if (selection) return selection;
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
  const selectedPathSummary = selectionSummary(value);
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
        {["Result", ...path].map((part, depth) => <span key={JSON.stringify(path.slice(0, depth))}>
          {depth > 0 && <ChevronRightIcon aria-hidden="true" />}
          {depth === path.length ? <strong>{part}</strong> : <button type="button" onClick={() => open(path.slice(0, depth))}>{part}</button>}
        </span>)}
      </nav>
      <input type="search" aria-label="Filter result fields" placeholder="Filter fields…" value={filter}
        onChange={(event) => { setFilter(event.target.value); setPage(0); }} />
    </div>
    {selectedPathSummary && <p className={styles.selectionSummary} role="status">{selectedPathSummary}</p>}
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

export function OperationResultPreview({ stdout, truncated, expectedVersion, expectedFingerprint, expectedCommand }: {
  stdout: string; truncated: boolean; expectedVersion?: string; expectedFingerprint?: string | null; expectedCommand?: string;
}): ReactElement | null {
  const result = useMemo(() => {
    const first = stdout.trimStart()[0];
    if (truncated || (first !== "{" && first !== "[")) return null;
    try {
      const parsed: unknown = JSON.parse(stdout);
      if (!isContainer(parsed)) return null;
      if (expectedVersion !== undefined && !isCompleteAnalysisReport(parsed, expectedVersion, expectedFingerprint, expectedCommand)) return null;
      return parsed;
    } catch { return null; }
  }, [stdout, truncated, expectedVersion, expectedFingerprint, expectedCommand]);
  return result ? <ResultFields key={stdout} result={result} /> : null;
}
