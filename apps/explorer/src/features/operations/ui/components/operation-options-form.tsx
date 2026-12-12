import { useState, type ReactElement } from "react";

import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import styles from "@explorer/features/operations/ui/components/operations-page.module.css";
import type { OptionValues } from "@explorer/features/operations/ui/model/operation-form.types.js";

import type { BrowserOperationOption } from "@monoatlas/cli/operations";

interface OperationOptionsFormProps {
  entries: Array<[string, BrowserOperationOption]>;
  values: OptionValues;
  requiredOptions: string[];
  onChange: (flag: string, value: string | boolean | string[]) => void;
}

const commonOptions: Record<string, string> = {
  "--dry-run": "Preview changes", "--design": "Design file", "--since": "Changes since",
  "--owner": "Owner", "--search": "Search", "--suite": "Test suite", "--format": "Output format",
};

const shortHints: Record<string, string> = {
  "--owner": "Limit the command to specific workspaces. Enter one ID per line.",
  "--since": "Compare files with a commit or branch. HEAD means your latest commit.",
  "--design": "Enter a design path, or use - to upload or paste JSON.",
  "--search": "Enter a term to narrow the results.",
  "--format": "Choose how to display the command result.",
};

function OptionField({ flag, option, value, required, onChange }: {
  flag: string; option: BrowserOperationOption; value: OptionValues[string] | undefined;
  required: boolean; onChange: OperationOptionsFormProps["onChange"];
}): ReactElement {
  const words = flag.slice(2).replaceAll("-", " ");
  const name = commonOptions[flag] ?? words.charAt(0).toUpperCase() + words.slice(1);
  const example = ({ "--since": "HEAD", "--owner": "client", "--design": "design.json" } as Record<string, string>)[flag] ?? option.value;
  const id = `operation-flag-${flag.slice(2)}`;
  const help = `${id}-help`;
  const label = <span className={styles.fieldLabel}><span>{name}</span>{required && <small>Required</small>}</span>;
  if (option.kind === "boolean") return <label className={styles.toggleField}>
    <input type="checkbox" aria-label={flag} aria-describedby={help} checked={value === true}
      onChange={(event) => onChange(flag, event.target.checked)} />
    <span>{label}<span id={help} className={styles.fieldHelp}>{option.description}</span></span>
  </label>;

  const inputProps = { id, "aria-label": flag, "aria-describedby": help, required, className: styles.textInput };
  return <div className={styles.field}>
    <div className={styles.fieldHeading}><label htmlFor={id}>{label}</label>
      {shortHints[flag] && <HelpButton label={`About ${flag}`} heading={<code>{flag}</code>}>{option.description}</HelpButton>}</div>
    {option.repeatable ? <textarea {...inputProps} rows={2} placeholder={example}
      value={Array.isArray(value) ? value.join("\n") : typeof value === "string" ? value : ""}
      onChange={(event) => onChange(flag, event.target.value.split("\n"))} />
      : option.choices?.length ? <select {...inputProps} value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(flag, event.target.value)}>
        <option value="">CLI default</option>{option.choices.map((choice) => <option key={choice}>{choice}</option>)}
      </select>
      : <input {...inputProps} type={option.kind === "number" ? "number" : "text"} placeholder={example}
        value={typeof value === "string" ? value : ""} onChange={(event) => onChange(flag, event.target.value)} />}
    <span id={help} className={styles.fieldHelp}>{shortHints[flag] ?? option.description}{option.repeatable && !shortHints[flag] ? " One value per line." : ""}</span>
  </div>;
}

export function OperationOptionsForm({ entries, values, requiredOptions, onChange }: OperationOptionsFormProps): ReactElement | null {
  const [filter, setFilter] = useState("");
  if (!entries.length) return null;
  const primary = new Set(entries.length <= 4 ? entries.map(([flag]) => flag) : [
    ...requiredOptions,
    ...Object.keys(commonOptions).filter((flag) => entries.some(([name]) => name === flag)).slice(0, 3),
  ]);
  const advanced = entries.filter(([flag]) => !primary.has(flag));
  const applied = advanced.filter(([flag]) => {
    const value = values[flag];
    return Array.isArray(value) ? value.some(Boolean) : Boolean(value);
  }).length;
  const term = filter.trim().toLowerCase();
  const matches = advanced.filter(([flag, option]) => `${flag} ${option.description}`.toLowerCase().includes(term));
  const renderField = ([flag, option]: [string, BrowserOperationOption]): ReactElement =>
    <OptionField key={flag} flag={flag} option={option} value={values[flag]} required={requiredOptions.includes(flag)} onChange={onChange} />;
  return <>
    {primary.size > 0 && <div className={styles.optionGrid}>{entries.filter(([flag]) => primary.has(flag)).map(renderField)}</div>}
    {advanced.length > 0 && <details className={styles.optionsDetails}>
      <summary>More options <span>({advanced.length})</span>{applied > 0 && <strong className={styles.appliedOptions}>{applied} set</strong>}</summary>
      {advanced.length > 6 && <input className={styles.optionFilter} type="search" aria-label="Filter more options"
        placeholder="Find an option…" value={filter} onChange={(event) => setFilter(event.target.value)} />}
      <div className={styles.optionGrid}>{matches.map(renderField)}</div>
      {matches.length === 0 && <p className={styles.fieldHelp}>No options match this search.</p>}
    </details>}
  </>;
}
