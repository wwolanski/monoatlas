import { RepositoryReviewPanel } from "@web/features/architecture-explorer/ui/components/repository/repository-review-panel.js";
import type { RepositoryReviewProps } from "@web/features/architecture-explorer/ui/model/repository-review.types.js";

import type { ReactElement } from "react";

export function RepositoryReview({ config, baseline }: RepositoryReviewProps): ReactElement {
  return <RepositoryReviewPanel config={config} baseline={baseline} />;
}
