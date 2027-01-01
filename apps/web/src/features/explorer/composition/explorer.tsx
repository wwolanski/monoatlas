import { getRepositoryRuleLocations } from "@monoatlas/analyzer/architecture";
import { Tooltip } from "radix-ui";
import { useMemo, type ReactElement, type ReactNode } from "react";

import { Navigation } from "@web/shared/ui/components/navigation.js";

import { Library } from "@web/features/explorer/ui/components/library.js";
import { Workspace } from "@web/features/explorer/ui/components/workspace.js";
import type { WorkspaceProps } from "@web/features/explorer/ui/components/workspace.types.js";
import { ExplorerProvider } from "@web/features/explorer/ui/providers/ui-state/provider.js";

import type { ArchitectureReferenceNode, RepositoryModelReference } from "@monoatlas/analyzer/architecture";

const emptyNodes: readonly ArchitectureReferenceNode[] = [];

export function Explorer(props: WorkspaceProps): ReactElement {
  return <ExplorerProvider repository={props.repository} project={props.project} onConfigure={props.onConfigure} onSelect={props.onSelect}>
    <Workspace {...props} />
  </ExplorerProvider>;
}

export function RuleLibrary({ nodes = emptyNodes, reference, children }: { reference?: RepositoryModelReference; nodes?: readonly ArchitectureReferenceNode[]; children?: ReactNode }): ReactElement {
  const locations = useMemo(() => reference && getRepositoryRuleLocations(reference), [reference]);
  return <Tooltip.Provider delayDuration={300}>
    <Navigation>{children}</Navigation>
    <Library nodes={nodes} locations={locations} />
  </Tooltip.Provider>;
}
