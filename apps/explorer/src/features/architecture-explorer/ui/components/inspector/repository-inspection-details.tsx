import { inspectRepositoryModelPath } from "@monoatlas/analyzer/architecture";
import { TextField } from "@radix-ui/themes";
import { useMemo, useState } from "react";

import { cx } from "@explorer/features/architecture-explorer/ui/components/styles.js";

import type { RepositoryModelConfig, RepositoryModelInspection } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function RepositoryInspectionDetails({ config, selection }: { config: RepositoryModelConfig; selection: RepositoryModelInspection }): ReactElement {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState(selection.path);
  const result = useMemo(() => {
    if (!open) return null;
    try {
      const model = path === selection.path ? selection : inspectRepositoryModelPath(config, path);
      return { json: JSON.stringify(model, null, 2), error: null };
    } catch (failure) { return { json: null, error: failure instanceof Error ? failure.message : String(failure) }; }
  }, [open, config, selection, path]);
  return <details className={cx("inspector-disclosure layout-example")} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Full inspection model</summary>
    {open && <><label className={cx("model-path-label")}>Repository inspection path
      <TextField.Root size="1" value={path} onChange={(event) => setPath(event.target.value)} />
    </label>
      {result?.error ? <p role="alert">{result.error}</p> : <pre data-testid="repository-model-inspection"><code>{result?.json}</code></pre>}
    </>}
  </details>;
}
