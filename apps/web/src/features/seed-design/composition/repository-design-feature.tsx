import { useState } from "react";

import { createRepositoryDesignStore } from "@web/features/seed-design/application/state/store/repository-design-store.js";
import { RepositoryDesigner } from "@web/features/seed-design/ui/components/repository/repository-designer.js";
import { RepositoryDesignContext } from "@web/features/seed-design/ui/providers/application-state/repository-design-context.js";

import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

interface RepositoryDesignFeatureProps { renderReview: (config: RepositoryModelConfig, baseline: RepositoryModelConfig) => ReactNode; }

export function RepositoryDesignFeature({ renderReview }: RepositoryDesignFeatureProps): ReactElement {
  const [store] = useState(() => createRepositoryDesignStore());
  return <RepositoryDesignContext.Provider value={store}><RepositoryDesigner renderReview={renderReview} /></RepositoryDesignContext.Provider>;
}
