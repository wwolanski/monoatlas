import { IconButton, Tooltip } from "@radix-ui/themes";
import { ArrowLeft, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { SemanticMark } from "@explorer/shared/ui/components/architecture/architecture-visuals.js";

import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";

import type { SemanticIdentity } from "@monoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

export function ConfigurationDetail({ title, context, identity, mark, onClose, back, children }: {
  title: string;
  context: string;
  identity?: SemanticIdentity;
  mark?: ReactNode;
  onClose: () => void;
  back?: { label: string; onClick: () => void };
  children: ReactNode;
}): ReactElement {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, [title]);
  return <aside ref={panel} tabIndex={-1} className={styles["configuration-detail"]} aria-label={title} onKeyDown={(event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    event.stopPropagation();
    if (back) back.onClick();
    else onClose();
  }}>
    <header className={styles.detailHeading}>
      {mark ?? (identity && <SemanticMark className={styles["configuration-semantic-mark"]} identity={identity} />)}
      <div><p>{context}</p><h2>{title}</h2></div>
      {back && <Tooltip content={back.label}><IconButton type="button" size="2" variant="ghost" color="gray"
        data-panel-back="" aria-label={back.label} onClick={back.onClick}><ArrowLeft size={16} aria-hidden="true" /></IconButton></Tooltip>}
      <Tooltip content={`Close ${title}`}><IconButton type="button" size="2" variant="ghost" color="gray"
        data-panel-back={back ? undefined : ""} aria-label={`Close ${title}`} onClick={onClose}><X size={16} aria-hidden="true" /></IconButton></Tooltip>
    </header>
    {children}
  </aside>;
}
