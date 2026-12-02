import { type ReactElement } from "react";

import { AppShell } from "@web/app/layout/app-shell.js";
import { openSeedPreview } from "@web/app/routes/seed-handoff.js";

import { ArchitectureExplorer, RepositoryReview } from "@web/features/architecture-explorer/index.js";
import { ContractChangesFeature } from "@web/features/contract-changes/index.js";
import { RuleReference } from "@web/features/registry/index.js";
import { SeedDesignFeature } from "@web/features/seed-design/index.js";
import { TestingEvidence } from "@web/features/test-system/index.js";

export function StructurePage(): ReactElement {
  return <SeedDesignFeature onOpenSeed={openSeedPreview} renderRuleReference={(code, presentation) => <RuleReference code={code} presentation={presentation} />}>{(workspace) => <ArchitectureExplorer {...workspace}
    contractChangesAction={<ContractChangesFeature key={workspace.contextId} model={workspace.policyModel} edit={workspace.contractEdit} transitions={workspace.contractTransitions} />}
    renderRuleReference={(code, presentation) => <RuleReference code={code} presentation={presentation} />}
    renderWorkspace={(slots) => <AppShell {...slots} page="structure" topbarActions={<><RepositoryReview config={workspace.repositoryConfig} baseline={workspace.repositoryBaseline} disabled={!workspace.repositoryValid} /><TestingEvidence />{workspace.repositoryActions}</>} />} />}</SeedDesignFeature>;
}
