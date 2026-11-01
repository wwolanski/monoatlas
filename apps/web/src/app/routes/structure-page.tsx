import { type ReactElement } from "react";

import { AppShell } from "@web/app/layout/app-shell.js";

import { ArchitectureExplorer, RepositoryReview } from "@web/features/architecture-explorer/index.js";
import { ContractChangesFeature } from "@web/features/contract-changes/index.js";
import { RuleReference } from "@web/features/registry/index.js";
import { SeedDesignFeature, RepositoryDesignFeature } from "@web/features/seed-design/index.js";

export function StructurePage(): ReactElement {
  if (new URLSearchParams(window.location.search).get("view") === "repository") return <RepositoryDesignFeature renderReview={(config, baseline) => <RepositoryReview config={config} baseline={baseline} />} />;
  return <SeedDesignFeature renderRuleReference={(code, presentation) => <RuleReference code={code} presentation={presentation} />}>{(workspace) => <ArchitectureExplorer {...workspace}
    contractChangesAction={<ContractChangesFeature model={workspace.policyModel} edit={workspace.contractEdit} transitions={workspace.contractTransitions} />}
    renderRuleReference={(code, presentation) => <RuleReference code={code} presentation={presentation} />}
    renderWorkspace={(slots) => <AppShell {...slots} page="structure" />} />}</SeedDesignFeature>;
}
