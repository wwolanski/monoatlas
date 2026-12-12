import { useEffect, type ReactElement } from "react";

import { openSeedPreview } from "@explorer/app/routes/seed-handoff.js";
import { Navigation } from "@explorer/shared/ui/components/navigation.js";

import { ArchitectureExplorer, RepositoryReview } from "@explorer/features/architecture-explorer/index.js";
import { ContractChangesFeature } from "@explorer/features/contract-changes/index.js";
import { Explorer, RuleReference } from "@explorer/features/explorer/index.js";
import { SeedDesignFeature } from "@explorer/features/seed-design/index.js";
import { TestingEvidence } from "@explorer/features/test-system/index.js";

import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";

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

export function LearnPage(): ReactElement {
  return <SeedDesignFeature renderStart={(content, project) => <><Navigation page="learn" project={project} />{content}</>}
    onOpenSeed={openSeedPreview} renderRuleReference={renderRuleReference}>{(workspace) => <>
      <LocationLink select={workspace.onSelectPath} entries={workspace.project.entries} />
      <ArchitectureExplorer {...workspace} renderRuleReference={renderRuleReference}
        contractChangesAction={<ContractChangesFeature key={workspace.contextId} model={workspace.policyModel} edit={workspace.contractEdit} transitions={workspace.contractTransitions} />}
        renderWorkspace={(slots) => <Explorer {...slots} projectControls={workspace.projectControls}
          repository={{ reference: workspace.repositoryReference, inspection: workspace.repositoryInspection }}
          project={workspace.project} onConfigure={workspace.onConfigureDecision}
          historyControl={workspace.historyControl} activeFeatureName={workspace.activeFeatureName} actions={<>
          <RepositoryReview config={workspace.repositoryConfig} baseline={workspace.repositoryBaseline} disabled={!workspace.repositoryValid} />
          <TestingEvidence />{workspace.repositoryActions}
        </>} />} />
    </>}</SeedDesignFeature>;
}
