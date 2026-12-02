import { Button, Dialog } from "@radix-ui/themes";
import { FileChartColumnIncreasing } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";

import { DialogHeading } from "@web/shared/ui/components/view-heading.js";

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
        <FileChartColumnIncreasing size={15} aria-hidden="true" />Analysis report
      </Button>
    </Dialog.Trigger>
    <Dialog.Content maxWidth="1120px" className={styles.dialog}>
      <DialogHeading title="Analysis report" description="Inspect CLI findings, compare runs, or review a saved plan."
        icon={<FileChartColumnIncreasing />} tone="blue" closeLabel="Close analysis report" />
      <div className={styles.body}>{children}</div>
    </Dialog.Content>
  </Dialog.Root>;
}
