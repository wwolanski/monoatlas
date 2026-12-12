import { TextField } from "@radix-ui/themes";
import { useEffect, useRef, useState, type ReactElement } from "react";

interface FeatureNameFieldProps {
  value: string;
  onCommit: (value: string) => void;
  invalid: boolean;
  describedBy?: string;
}

/** Keep typing local while the repository projection catches up after a pause. */
export function FeatureNameField({ value, onCommit, invalid, describedBy }: FeatureNameFieldProps): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const [source, setSource] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<(() => void) | null>(null);
  if (value !== source) {
    setSource(value);
    setDraft(null);
  }

  useEffect(() => {
    if (draft === null) return;
    const commit = (): void => {
      if (pending.current !== commit) return;
      pending.current = null;
      setDraft(null);
      if (draft !== value) onCommit(draft);
    };
    pending.current = commit;
    const timer = window.setTimeout(commit, 220);
    const handleChange = (event: Event): void => {
      if (event.target !== input.current) commit();
    };
    document.addEventListener("change", handleChange, true);
    // Flush before the workspace saves its current document when the tab closes.
    window.addEventListener("pagehide", commit, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("change", handleChange, true);
      window.removeEventListener("pagehide", commit, true);
      pending.current = null;
    };
  }, [draft, onCommit, value]);

  return <TextField.Root ref={input} value={draft ?? value} aria-invalid={invalid} aria-describedby={describedBy}
    onChange={(event) => setDraft(event.target.value)} onBlur={() => pending.current?.()}
    onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) pending.current?.(); }} />;
}
