import { type ReactElement, type ReactNode } from "react";

import { EmptyState } from "@web/shared/ui/fields.js";

import { Configuration } from "@web/features/seed-design/ui/components/configuration/configuration-panel.js";
import { SeedDialog } from "@web/features/seed-design/ui/components/export/seed-dialog.js";
import { useSeedDesign } from "@web/features/seed-design/ui/hooks/application-state/use-seed-design.js";
import { SeedDesignProvider } from "@web/features/seed-design/ui/providers/application-state/seed-design-provider.js";

import type { SeedProject } from "@repoatlas/analyzer/architecture";

interface SeedWorkspace {
  project: SeedProject;
  activeFeatureName: string;
  featureCount: number;
  projectionError: string | null;
  sidebar: ReactNode;
  exportAction: ReactNode;
}
interface SeedDesignFeatureProps { children: (workspace: SeedWorkspace) => ReactNode; }

function SeedDesignWorkspace({ children }: SeedDesignFeatureProps): ReactNode {
  const state = useSeedDesign();
  const reference = state.project.references.find((item) => item.nodes.some((node) => node.role === "feature" && node.owner === state.activeFeatureName)) ?? state.project.references[0];
  const sidebar = reference ? <Configuration {...state} featureName={state.activeFeatureName}
    setFeatureName={(name) => state.renameFeature(state.activeFeatureName, name)} selectFeatureName={state.setActiveFeatureName}
    reference={reference} decisionRecord={reference.decisionRecord} /> : <EmptyState title="No architecture">Configure a feature to begin.</EmptyState>;
  return children({ project: state.project, activeFeatureName: state.activeFeatureName, featureCount: state.design.featureNames.length,
    projectionError: state.projectionError, sidebar,
    exportAction: <SeedDialog design={state.design} project={state.project} disabled={!state.valid} /> });
}

export function SeedDesignFeature({ children }: SeedDesignFeatureProps): ReactElement {
  return <SeedDesignProvider><SeedDesignWorkspace>{children}</SeedDesignWorkspace></SeedDesignProvider>;
}
