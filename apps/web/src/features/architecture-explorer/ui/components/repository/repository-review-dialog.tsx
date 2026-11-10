import { Cross2Icon, FileTextIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton } from "@radix-ui/themes";
import { useState, type ReactElement, type ReactNode } from "react";

import styles from "@web/features/architecture-explorer/ui/components/repository/repository-review-dialog.module.css";

interface RepositoryReviewDialogProps {
  disabled?: boolean;
  children: ReactNode;
}

export function RepositoryReviewDialog({ disabled = false, children }: RepositoryReviewDialogProps): ReactElement {
  const [open, setOpen] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger>
      <Button type="button" variant="ghost" color="gray" size="2" disabled={disabled}>
        <FileTextIcon aria-hidden="true" />Analysis report
      </Button>
    </Dialog.Trigger>
    <Dialog.Content maxWidth="1120px" className={styles.dialog}>
      <header className={styles.heading}>
        <div className={styles.titleGroup}>
          <Dialog.Title mb="0">Analysis report</Dialog.Title>
          <Dialog.Description className={styles.description}>Review an imported CLI report and current architecture evidence.</Dialog.Description>
        </div>
        <Dialog.Close>
          <IconButton type="button" variant="ghost" color="gray" aria-label="Close analysis report">
            <Cross2Icon />
          </IconButton>
        </Dialog.Close>
      </header>
      <div className={styles.body}>{children}</div>
    </Dialog.Content>
  </Dialog.Root>;
}
