import { IconButton, Tooltip } from "@radix-ui/themes";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { motion } from "motion/react";

import { Navigation } from "@web/shared/ui/components/navigation.js";
import styles from "@web/shared/ui/components/workspace-layout.module.css";

import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";
import type { ReactElement, ReactNode } from "react";

interface WorkspaceLayoutProps extends WorkspaceSlots {
  page: "structure" | "operations";
  project?: ReactNode;
  actions?: ReactNode;
  historyControl?: ReactNode;
  overlays?: ReactNode;
  inspectorVisible: boolean;
  onInspectorVisibilityChange: (visible: boolean) => void;
}

export function WorkspaceLayout({ page, project, actions, sidebar, toolbar, children, historyControl, footer, inspector,
  inspectorVisible, onInspectorVisibilityChange, overlays }: WorkspaceLayoutProps): ReactElement {
  const operations = page === "operations";
  const toggle = inspectorVisible ? "Hide inspector" : "Show inspector";
  return <div className={styles.workspace} data-page={page}>
    <a className={styles.skip} href="#workspace-main">{operations ? "Skip to workspace" : "Skip to project tree"}</a>
    <Navigation project={project}>
      {actions}
      <Tooltip content={toggle}><IconButton size="2" variant="ghost" color="gray" aria-label={toggle} aria-expanded={inspectorVisible}
        onClick={() => onInspectorVisibilityChange(!inspectorVisible)}>{inspectorVisible ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</IconButton></Tooltip>
    </Navigation>
    <div className={styles.grid} data-inspector={inspectorVisible}>
      <aside className={styles.sidebar} aria-label={operations ? "Commands" : "Configuration"}>{sidebar}</aside>
      <main className={styles.main} id="workspace-main" tabIndex={-1} aria-label={operations ? "Repository operations" : "Repository explorer"}>
        <div className={styles.toolbar} data-testid="workspace-toolbar">{toolbar}</div>
        <motion.div layoutScroll className={styles.scroll} data-testid="workspace-content">{children}</motion.div>
        {historyControl}
        <footer className={styles.footer}>{footer}</footer>
      </main>
      <aside className={styles.inspector} hidden={!inspectorVisible} aria-label="Inspector">{inspector}</aside>
    </div>
    {overlays}
  </div>;
}
