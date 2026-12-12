import { getRepositoryRuleLocations } from "@monoatlas/analyzer/architecture";
import { Tooltip } from "radix-ui";
import { useMemo, type ReactElement, type ReactNode } from "react";

import { Navigation } from "@explorer/shared/ui/components/navigation.js";

import { Library } from "@explorer/features/explorer/ui/components/library.js";
import { Workspace } from "@explorer/features/explorer/ui/components/workspace.js";
import type { WorkspaceProps } from "@explorer/features/explorer/ui/components/workspace.types.js";
import { ExplorerProvider } from "@explorer/features/explorer/ui/providers/ui-state/provider.js";

import type { ArchitectureReferenceNode, RepositoryModelReference } from "@monoatlas/analyzer/architecture";

export function Explorer(props: WorkspaceProps): ReactElement {
  return <ExplorerProvider repository={props.repository} project={props.project} onConfigure={props.onConfigure} onSelect={props.onSelect}>
    <Workspace {...props} />
  </ExplorerProvider>;
}

export function RuleLibrary({ nodes = [], reference, children }: { reference?: RepositoryModelReference; nodes?: readonly ArchitectureReferenceNode[]; children?: ReactNode }): ReactElement {
  const locations = useMemo(() => reference && getRepositoryRuleLocations(reference), [reference]);
  return <Tooltip.Provider delayDuration={300}><div className="desktop">
    <Navigation page="rules">{children}</Navigation>
    <Library nodes={nodes} locations={locations} />
  </div></Tooltip.Provider>;
}
