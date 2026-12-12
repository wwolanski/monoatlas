import { Button, Dialog, IconButton, Tooltip } from "@radix-ui/themes";
import { GraduationCap } from "lucide-react";

import styles from "@explorer/shared/ui/components/education-help.module.css";

import type { ReactElement, ReactNode } from "react";

// Use the summary for quick orientation and the modal for rationale or examples.
export function EducationHelp({ label, title, summary, children }: {
  label: string;
  title: string;
  summary: string;
  children: ReactNode;
}): ReactElement {
  return <Dialog.Root>
    <Tooltip content={summary}>
      <Dialog.Trigger>
        <IconButton type="button" className={styles.trigger} size="2" variant="ghost" color="gray" aria-label={label}>
          <GraduationCap size={17} aria-hidden="true" />
        </IconButton>
      </Dialog.Trigger>
    </Tooltip>
    <Dialog.Content className={styles.dialog} maxWidth="520px">
      <span className={styles.mark}><GraduationCap size={22} aria-hidden="true" /></span>
      <Dialog.Title>{title}</Dialog.Title>
      <Dialog.Description className={styles.summary}>{summary}</Dialog.Description>
      <div className={styles.content}>{children}</div>
      <div className={styles.actions}><Dialog.Close><Button type="button" variant="soft">Done</Button></Dialog.Close></div>
    </Dialog.Content>
  </Dialog.Root>;
}
