import { RepositoryReviewDialog } from "@web/features/architecture-explorer/ui/components/repository/repository-review-dialog.js";
import { RepositoryReviewPanel } from "@web/features/architecture-explorer/ui/components/repository/repository-review-panel.js";
import type { RepositoryReviewProps } from "@web/features/architecture-explorer/ui/model/repository-review.types.js";

import type { ReactElement } from "react";

interface RepositoryReviewFeatureProps extends RepositoryReviewProps { disabled?: boolean }

export function RepositoryReview({ config, baseline, disabled = false }: RepositoryReviewFeatureProps): ReactElement {
  return <RepositoryReviewPanel config={config} baseline={baseline}>
    {(content) => <RepositoryReviewDialog disabled={disabled}>{content}</RepositoryReviewDialog>}
  </RepositoryReviewPanel>;
}
