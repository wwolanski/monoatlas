import { resolveArchitectureImportModel } from "@monoatlas/analyzer/architecture";
import { useMemo, type ReactElement } from "react";

import { ArchitectureExplorerView } from "@explorer/features/architecture-explorer/ui/components/architecture-explorer-view.js";
import type { ArchitectureExplorerProps } from "@explorer/features/architecture-explorer/ui/components/architecture-explorer-view.types.js";
import { ArchitectureExplorerUIStateProvider } from "@explorer/features/architecture-explorer/ui/providers/ui-state/provider.js";
import { selectActiveReference, selectProjectTreeEntries } from "@explorer/features/architecture-explorer/ui/state/selectors/selectors.js";

export function ArchitectureExplorer(props: ArchitectureExplorerProps): ReactElement {
  const context = props.contextId ? `${props.contextId}:${props.activeFeatureName}` : props.activeFeatureName;
  const treeNodes = useMemo(() => [...new Map([
    ...props.project.references.flatMap((reference) => reference.nodes),
    ...(props.contractNodes ?? []),
    ...selectProjectTreeEntries(props.project),
  ].map((node) => [node.path, node])).values()], [props.project, props.contractNodes]);
  const ownerRoots = useMemo(() => [...props.workspaceOwners?.keys() ?? []], [props.workspaceOwners]);
  const availableImportSourcesByScope = useMemo(() => {
    const projectModel = resolveArchitectureImportModel({ references: props.project.references, nodes: selectProjectTreeEntries(props.project).filter((node) => !("technical" in node && node.technical === true)) });
    const activeReference = selectActiveReference(props.project, props.activeFeatureName);
    const referenceModel = resolveArchitectureImportModel({ references: props.project.references, nodes: activeReference?.nodes ?? [] });
    return {
      [`project:${context}`]: projectModel.sources,
      [`reference:${context}`]: referenceModel.sources,
    };
  }, [props.project, props.activeFeatureName, context]);
  return <ArchitectureExplorerUIStateProvider revealPath={props.selectedPath} activeOwnerRoot={props.activeOwnerRoot} ownerRoots={ownerRoots} policySubject={props.policySelection ? `${props.contextId ?? ""}:${props.policySelection.owner}:${props.policySelection.effectId}` : null} activeFeatureName={context} referenceNodes={treeNodes} availableImportSourcesByScope={availableImportSourcesByScope}>
    <ArchitectureExplorerView {...props} />
  </ArchitectureExplorerUIStateProvider>;
}
