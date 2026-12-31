import { ArrowLeft } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";

import { openSeedPreview } from "@web/app/routes/seed-handoff.js";
import { Navigation } from "@web/shared/ui/components/navigation.js";
import { webRoutes } from "@web/shared/ui/routes.js";

import { ArchitectureExplorer, RepositoryReview } from "@web/features/architecture-explorer/index.js";
import { ContractChangesFeature } from "@web/features/contract-changes/index.js";
import { Explorer, RuleLibrary, RuleReference } from "@web/features/explorer/index.js";
import { SeedDesignFeature } from "@web/features/seed-design/index.js";
import { TestingEvidence } from "@web/features/test-system/index.js";

import type { AnalysisReviewProjection } from "@monoatlas/analyzer/architecture";
import type { Page } from "@web/shared/ui/navigation.types.js";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

const renderRuleReference: RenderRuleReference = (code, presentation) => <RuleReference code={code} presentation={presentation} />;

function LocationLink({ select, entries }: { select: (path: string) => void; entries: readonly { path: string }[] }): null {
  useEffect(() => {
    const url = new URL(location.href);
    const path = url.searchParams.get("path");
    if (!path) return;
    if (entries.some((entry) => entry.path === path)) select(path);
    url.searchParams.delete("path");
    history.replaceState(history.state, "", url);
  }, [entries, select]);
  return null;
}

export default function ProjectPage({ page }: { page: Page }): ReactElement {
  const [analysisProjection, setAnalysisProjection] = useState<AnalysisReviewProjection | null>(null);
  return <SeedDesignFeature renderStart={(content, project) => page === "operations" ? null
    : page === "rules" ? <RuleLibrary /> : <><Navigation project={project} />{content}</>}
    onOpenSeed={openSeedPreview} renderRuleReference={renderRuleReference}>{(workspace) =>
    page === "operations" ? null : page === "rules" ?
    <RuleLibrary reference={workspace.repositoryReference} nodes={workspace.project.entries}>
      <a href={webRoutes.structure}><ArrowLeft size={15} />Back to project</a>
    </RuleLibrary> : <>
      <LocationLink select={workspace.onSelectPath} entries={workspace.project.entries} />
      <ArchitectureExplorer {...workspace} analysisProjection={analysisProjection} renderRuleReference={renderRuleReference}
        contractChangesAction={<ContractChangesFeature key={workspace.contextId} model={workspace.policyModel} edit={workspace.contractEdit} transitions={workspace.contractTransitions} />}
        renderWorkspace={(slots) => <Explorer {...slots} projectControls={workspace.projectControls}
          repository={{ reference: workspace.repositoryReference, inspection: workspace.repositoryInspection }}
          project={workspace.project} onConfigure={workspace.onConfigureDecision}
          historyControl={workspace.historyControl} activeFeatureName={workspace.activeFeatureName} actions={<>
          <RepositoryReview config={workspace.repositoryConfig} baseline={workspace.repositoryBaseline} disabled={!workspace.repositoryValid}
            onAnalysisProjectionChange={setAnalysisProjection} />
          <TestingEvidence />{workspace.repositoryActions}
        </>} />} />
    </>}</SeedDesignFeature>;
}
