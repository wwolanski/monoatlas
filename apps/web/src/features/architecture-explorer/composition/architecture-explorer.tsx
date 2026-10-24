import { resolveArchitectureImportModel } from "@repoatlas/analyzer/architecture";
import { useMemo, type ReactElement } from "react";

import { ArchitectureExplorerView } from "@web/features/architecture-explorer/ui/components/architecture-explorer-view.js";
import type { ArchitectureExplorerProps } from "@web/features/architecture-explorer/ui/components/architecture-explorer-view.types.js";
import { ArchitectureExplorerUIStateProvider } from "@web/features/architecture-explorer/ui/providers/ui-state/provider.js";
import { selectActiveReference, selectProjectTreeEntries } from "@web/features/architecture-explorer/ui/state/selectors/selectors.js";

export function ArchitectureExplorer(props: ArchitectureExplorerProps): ReactElement {
  const treeNodes = useMemo(() => [...new Map([
    ...props.project.references.flatMap((reference) => reference.nodes),
    ...selectProjectTreeEntries(props.project),
  ].map((node) => [node.path, node])).values()], [props.project]);
  const availableImportSourcesByScope = useMemo(() => {
    const projectModel = resolveArchitectureImportModel({ references: props.project.references, nodes: selectProjectTreeEntries(props.project) });
    const activeReference = selectActiveReference(props.project, props.activeFeatureName);
    const referenceModel = resolveArchitectureImportModel({ references: props.project.references, nodes: activeReference?.nodes ?? [] });
    return {
      [`project:${props.activeFeatureName}`]: projectModel.sources,
      [`reference:${props.activeFeatureName}`]: referenceModel.sources,
    };
  }, [props.project, props.activeFeatureName]);
  return <ArchitectureExplorerUIStateProvider policySubject={props.policySelection ? `${props.policySelection.owner}:${props.policySelection.effectId}` : null} activeFeatureName={props.activeFeatureName} referenceNodes={treeNodes} availableImportSourcesByScope={availableImportSourcesByScope}>
    <ArchitectureExplorerView {...props} />
  </ArchitectureExplorerUIStateProvider>;
}
