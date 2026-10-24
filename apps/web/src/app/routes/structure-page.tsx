import { type ReactElement } from "react";

import { AppShell } from "@web/app/app-shell.js";

import { ArchitectureExplorer } from "@web/features/architecture-explorer/index.js";
import { ContractChangesFeature } from "@web/features/contract-changes/index.js";
import { RuleReference } from "@web/features/registry/index.js";
import { SeedDesignFeature } from "@web/features/seed-design/index.js";
import "@web/app/routes/structure.css";

export function StructurePage(): ReactElement {
  return <SeedDesignFeature renderRuleReference={(code) => <RuleReference code={code} />}>{(workspace) => <ArchitectureExplorer {...workspace}
    contractChangesAction={<ContractChangesFeature model={workspace.policyModel} edit={workspace.contractEdit} />}
    renderRuleReference={(code) => <RuleReference code={code} />}
    renderWorkspace={(slots) => <AppShell {...slots} page="structure" />} />}</SeedDesignFeature>;
}
