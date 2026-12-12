import { Button, IconButton, Tooltip } from "@radix-ui/themes";
import { CircleHelp, PanelRightClose, PanelRightOpen, Search } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, type ReactElement } from "react";

import { Navigation } from "@explorer/shared/ui/components/navigation.js";

import { Overlays } from "@explorer/features/explorer/ui/components/overlays.js";
import styles from "@explorer/features/explorer/ui/components/workspace.module.css";
import type { WorkspaceProps } from "@explorer/features/explorer/ui/components/workspace.types.js";
import { useExplorer } from "@explorer/features/explorer/ui/hooks/ui-state/use-explorer.js";

export function Workspace({ inspectorVisible, onInspectorVisibilityChange, sidebar, toolbar, footer, inspector, children, actions: tools, historyControl, projectControls, activeFeatureName }: WorkspaceProps): ReactElement {
  const { actions } = useExplorer();
  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      actions.update({ overlay: "search" });
    }
    window.addEventListener("keydown", shortcuts, true);
    return () => window.removeEventListener("keydown", shortcuts, true);
  }, [actions]);
  const toggle = inspectorVisible ? "Hide inspector" : "Show inspector";
  return <div className={styles.learn}>
    <a className={styles.skip} href="#workspace-main">Skip to project tree</a>
    <Navigation page="learn" project={projectControls}>
      <button className={styles.search} onClick={() => actions.update({ overlay: "search" })}><Search size={16} />Search…<kbd>Ctrl K</kbd></button>
      <Button color="gray" variant="ghost" onClick={() => actions.update({ overlay: "guide" })}><CircleHelp size={16} />Guide</Button>
      <div className={styles.tools}>{tools}</div>
      <Tooltip content={toggle}><IconButton size="2" variant="ghost" color="gray" aria-label={toggle} aria-expanded={inspectorVisible}
        onClick={() => onInspectorVisibilityChange(!inspectorVisible)}>{inspectorVisible ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</IconButton></Tooltip>
    </Navigation>
    <div className={styles.grid} data-inspector={inspectorVisible}>
      <aside className={styles.configuration} aria-label="Configuration">{sidebar}</aside>
      <main className={styles.tree} id="workspace-main" tabIndex={-1} aria-label="Repository explorer">
        <div className={styles.toolbar} data-testid="workspace-toolbar">{toolbar}</div>
        <motion.div layoutScroll className={styles.scroll} data-testid="workspace-content">{children}</motion.div>
        {historyControl}
        <footer className={styles.footer}>{footer}</footer>
      </main>
      <aside className={styles.inspector} hidden={!inspectorVisible} aria-label="Inspector">{inspector}</aside>
    </div>
    <Overlays feature={activeFeatureName} />
  </div>;
}
