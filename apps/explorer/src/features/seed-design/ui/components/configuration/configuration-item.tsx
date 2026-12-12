import { Tooltip } from "@radix-ui/themes";
import { Settings } from "lucide-react";

import { Entity } from "@explorer/shared/ui/components/entity.js";

import styles from "@explorer/features/seed-design/ui/components/configuration/learn.module.css";

import type { ReactElement, ReactNode } from "react";

export function ConfigurationItem({ id, label, hint, summary, open, onConfigure, children }: {
  id: string;
  label: string;
  hint: string;
  summary?: string;
  open: boolean;
  onConfigure: (trigger: HTMLButtonElement) => void;
  children?: ReactNode;
}): ReactElement {
  return <div className={styles.extension} data-active={open}>
    <Tooltip content={hint} side="right">
      <button type="button" aria-label={label} aria-expanded={open} onClick={(event) => onConfigure(event.currentTarget)}>
        <Entity kind={id} /><span>{label}{summary && <small>{summary}</small>}</span>
      </button>
    </Tooltip>
    <Tooltip content={"Configure " + label}>
      <button type="button" data-setting={id} aria-expanded={open} aria-label={"Configure " + label}
        onClick={(event) => onConfigure(event.currentTarget)}><Settings size={15} /></button>
    </Tooltip>
    {children}
  </div>;
}
