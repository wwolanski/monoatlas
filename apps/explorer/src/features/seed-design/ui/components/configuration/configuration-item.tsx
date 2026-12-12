import { Button } from "@radix-ui/themes";
import { ChevronRight } from "lucide-react";

import { SemanticMark } from "@explorer/shared/ui/components/architecture/architecture-visuals.js";

import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";

import type { SemanticIdentity } from "@monoatlas/analyzer/architecture";
import type { ReactElement, ReactNode, Ref } from "react";

// Keep current state and activation in this row. Open the editor for detailed choices.
export function ConfigurationItem({ label, identity, summary, actions, open = false, muted = false, configureRef, onConfigure }: {
  label: string;
  identity: SemanticIdentity;
  summary: ReactNode;
  actions?: ReactNode;
  open?: boolean;
  muted?: boolean;
  configureRef?: Ref<HTMLButtonElement>;
  onConfigure?: (trigger: HTMLButtonElement) => void;
}): ReactElement {
  return <section className={styles.item} aria-label={label} data-open={open} data-muted={muted || undefined}>
    <div className={styles.itemHeading}>
      <SemanticMark className={styles["configuration-semantic-mark"]} identity={identity} />
      <h4>{label}</h4>
      {actions}
    </div>
    <div className={styles.itemFooter}>
      <span>{summary}</span>
      {onConfigure && <Button ref={configureRef} type="button" size="1" variant="ghost" color={muted ? "gray" : undefined} aria-label={`Configure ${label}`} aria-expanded={open}
        onClick={(event) => onConfigure(event.currentTarget)}>Configure <ChevronRight size={14} aria-hidden="true" /></Button>}
    </div>
  </section>;
}
