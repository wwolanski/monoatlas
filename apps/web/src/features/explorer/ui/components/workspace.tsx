import { Button } from "@radix-ui/themes";
import { CircleHelp, Search } from "lucide-react";

import { useWorkspaceSearch } from "@web/shared/ui/components/use-workspace-search.js";
import { WorkspaceLayout } from "@web/shared/ui/components/workspace-layout.js";

import { Overlays } from "@web/features/explorer/ui/components/overlays.js";
import styles from "@web/features/explorer/ui/components/workspace.module.css";
import type { WorkspaceProps } from "@web/features/explorer/ui/components/workspace.types.js";
import { useExplorer } from "@web/features/explorer/ui/hooks/ui-state/use-explorer.js";

import type { ReactElement } from "react";

export function Workspace({ inspectorVisible, onInspectorVisibilityChange, sidebar, toolbar, footer, inspector, children, actions: tools, historyControl, projectControls, activeFeatureName }: WorkspaceProps): ReactElement {
  const { actions } = useExplorer();
  useWorkspaceSearch(() => actions.update({ overlay: "search" }));
  return <WorkspaceLayout page="structure" project={projectControls} sidebar={sidebar} toolbar={toolbar}
    inspector={inspector} inspectorVisible={inspectorVisible} onInspectorVisibilityChange={onInspectorVisibilityChange}
    footer={footer} historyControl={historyControl} overlays={<Overlays feature={activeFeatureName} />}
    actions={<>
      <button type="button" className={styles.search} onClick={() => actions.update({ overlay: "search" })}><Search size={16} />Search…<kbd>Ctrl K</kbd></button>
      <Button type="button" color="gray" variant="ghost" onClick={() => actions.update({ overlay: "guide" })}><CircleHelp size={16} />Guide</Button>
      <div className={styles.tools}>{tools}</div>
    </>}>
    {children}
  </WorkspaceLayout>;
}
