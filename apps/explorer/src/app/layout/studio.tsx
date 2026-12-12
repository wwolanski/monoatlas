import { IconButton, Tooltip } from "@radix-ui/themes";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { motion } from "motion/react";
import { useState, type ReactElement, type ReactNode } from "react";

import styles from "@explorer/app/layout/studio.module.css";
import { Navigation } from "@explorer/shared/ui/components/navigation.js";

import type { WorkspaceSlots } from "@explorer/shared/ui/workspace-slots.types.js";

export function Studio({ page, project, actions, sidebar, toolbar, inspector, children, footer, styleClassName }: WorkspaceSlots & {
  page: "operations"; actions?: ReactNode; project?: ReactNode;
}): ReactElement {
  const [expanded, setExpanded] = useState(true);
  const title = expanded ? "Hide inspector" : "Show inspector";
  return <div className={[styles.studio, styleClassName].filter(Boolean).join(" ")} data-page={page}>
    <a className={styles.skip} href="#workspace-main">Skip to workspace</a>
    <Navigation page={page} project={project}>{actions}
      {inspector && <Tooltip content={title}><IconButton size="2" variant="ghost" color="gray" aria-label={title} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</IconButton></Tooltip>}
    </Navigation>
    <div className={styles.layout} data-panels={sidebar ? expanded ? "three" : "two" : "one"}>
      {sidebar && <aside className={styles.sidebar} aria-label={"Commands"}>{sidebar}</aside>}
      <main className={styles.main} id="workspace-main" tabIndex={-1} aria-label={"Repository operations"}>
        {toolbar && <div className={styles.toolbar} data-testid="workspace-toolbar">{toolbar}</div>}
        <motion.div layoutScroll className={styles.content} data-testid="workspace-content">{children}</motion.div>
        {footer && <footer className={styles.footer}>{footer}</footer>}
      </main>
      {inspector && <aside className={styles.inspector} hidden={!expanded} aria-label="Inspector">{inspector}</aside>}
    </div>
  </div>;
}
