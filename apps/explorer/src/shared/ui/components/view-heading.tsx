import { Cross2Icon } from "@radix-ui/react-icons";
import { Dialog, IconButton } from "@radix-ui/themes";

import styles from "@explorer/shared/ui/components/view-heading.module.css";

import type { ReactElement, ReactNode } from "react";

interface HeadingProps {
  title: string;
  description?: ReactNode;
  icon: ReactNode;
  tone: "iris" | "teal" | "blue";
}

function HeadingMark({ icon, tone }: Pick<HeadingProps, "icon" | "tone">): ReactElement {
  return <span aria-hidden="true" data-tone={tone} className={styles.mark}>{icon}</span>;
}

export function WorkspaceHeading({ title, description, icon, tone, action, compact }: HeadingProps & { action?: ReactNode; compact?: boolean }): ReactElement {
  return <header className={styles.workspaceHeading} data-compact={compact || undefined}>
    <HeadingMark icon={icon} tone={tone} />
    <div className={styles.copy}><h1>{title}</h1>{description && <div className={styles.secondary}>{description}</div>}</div>
    {action && <div className={styles.action}>{action}</div>}
  </header>;
}

export function DialogHeading({ title, description, icon, tone, closeLabel }: HeadingProps & { closeLabel: string }): ReactElement {
  return <header className={styles.dialogHeading}>
    <HeadingMark icon={icon} tone={tone} />
    <div className={styles.copy}><Dialog.Title mb="0">{title}</Dialog.Title><Dialog.Description className={styles.secondary}>{description}</Dialog.Description></div>
    <Dialog.Close><IconButton variant="ghost" color="gray" aria-label={closeLabel} aria-keyshortcuts="Escape" title="Close (Esc)"><Cross2Icon /></IconButton></Dialog.Close>
  </header>;
}
