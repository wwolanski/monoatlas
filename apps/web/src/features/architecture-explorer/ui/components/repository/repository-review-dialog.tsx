import { Button, Dialog, Tooltip } from "@radix-ui/themes";
import { FileChartColumnIncreasing } from "lucide-react";
import { memo, useState, type ReactElement, type ReactNode } from "react";

import { DialogHeading } from "@web/shared/ui/components/view-heading.js";

import styles from "@web/features/architecture-explorer/ui/components/repository/repository-review-dialog.module.css";
import { RepositoryReviewPanel } from "@web/features/architecture-explorer/ui/components/repository/repository-review-panel.js";
import type { RepositoryReviewProps } from "@web/features/architecture-explorer/ui/model/repository-review.types.js";

const ReviewPanel = memo(RepositoryReviewPanel);

function dialogContent(content: ReactNode): ReactElement {
  return <Dialog.Content maxWidth="1120px" className={styles.dialog}>
    <DialogHeading title="Analysis report" description="Inspect CLI findings, compare runs, or review a saved plan."
      icon={<FileChartColumnIncreasing />} tone="blue" closeLabel="Close analysis report" />
    <div className={styles.body}>{content}</div>
  </Dialog.Content>;
}

export function RepositoryReview({ config, baseline, disabled = false, onAnalysisProjectionChange }: RepositoryReviewProps & { disabled?: boolean }): ReactElement {
  const [open, setOpen] = useState(false);
  const [lastReview, setLastReview] = useState<RepositoryReviewProps | null>(null);
  const review = open ? { config, baseline, onAnalysisProjectionChange } : lastReview;
  return <Dialog.Root open={open} onOpenChange={(next) => {
    if (!next) setLastReview({ config, baseline, onAnalysisProjectionChange });
    setOpen(next);
  }}>
    <Tooltip content="Analysis report"><Dialog.Trigger>
      <Button type="button" variant="ghost" color="gray" aria-label="Analysis report" size="2" disabled={disabled}>
        <FileChartColumnIncreasing size={17} aria-hidden="true" />
      </Button>
    </Dialog.Trigger></Tooltip>
    {review && <ReviewPanel {...review}>{dialogContent}</ReviewPanel>}
  </Dialog.Root>;
}
