import { Cross2Icon, FileTextIcon, InfoCircledIcon, MixerHorizontalIcon, StackIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton } from "@radix-ui/themes";
import { motion } from "motion/react";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import styles from "@web/app/layout/app-shell.module.css";

import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";


interface PanelDialogProps { title: string; children: ReactNode; icon: ReactNode; }
interface AppShellProps extends WorkspaceSlots { page: "structure" | "rules"; topbarActions?: ReactNode; }

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => setMatches(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [query]);
  return matches;
}

function PanelDialog({ title, children, icon }: PanelDialogProps): ReactElement {
  return <Dialog.Root>
    <Dialog.Trigger><Button variant="soft" color="gray" size="2">{icon}{title}</Button></Dialog.Trigger>
    <Dialog.Content className={styles.panelDialog} maxWidth="420px">
      <div className={styles.dialogHeading}><Dialog.Title>{title}</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label={`Close ${title}`}><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description className={styles.visuallyHidden}>{title === "Details" ? "Information about the selected item." : "Adjust your workspace view."}</Dialog.Description>
      {children}
    </Dialog.Content>
  </Dialog.Root>;
}

export function AppShell({ page, sidebar, toolbar, inspector, children, footer, styleClassName, topbarActions }: AppShellProps): ReactElement {
  const showSidebar = useMediaQuery("(min-width: 860px)");
  const showInspector = useMediaQuery("(min-width: 1180px)");
  const sidebarLabel = page === "structure" ? "Configuration" : "Filters";
  return <div className={[styles.appShell, page === "structure" ? styles.structureLayout : "", styleClassName ?? ""].filter(Boolean).join(" ")}>
    <header className={styles.appTopbar}>
      <a className={styles.appBrand} href="./structure.html" aria-label="RepoAtlas home"><span className={styles.brandSymbol}><StackIcon /></span><span>RepoAtlas<span className={styles.brandDot}>.</span></span></a>
      <span className={styles.topbarDivider} />
      <nav className={styles.appNav} aria-label="Main navigation">
        <a href="./structure.html" aria-current={page === "structure" ? "page" : undefined}><StackIcon />Structure</a>
        <a href="./index.html" aria-current={page === "rules" ? "page" : undefined}><FileTextIcon />Rules</a>
      </nav>
      <div className={styles.topbarEnd}>{topbarActions ?? <><span className={styles.localIndicator} /><span>Architecture workspace</span></>}</div>
    </header>
    <div className={[styles.workspaceGrid, showSidebar ? styles.hasSidebar : "", showInspector ? styles.hasInspector : ""].filter(Boolean).join(" ")}>
      {showSidebar && <aside className={styles.workspaceSidebar} aria-label={sidebarLabel}>{sidebar}</aside>}
      <main className={styles.workspaceMain} aria-label={page === "structure" ? "Repository explorer" : "Rule catalog"}>
        {(!showSidebar || !showInspector) && <div className={styles.mobilePanelControls}>
          {!showSidebar && <PanelDialog title={sidebarLabel} icon={<MixerHorizontalIcon />}>{sidebar}</PanelDialog>}
          {!showInspector && <PanelDialog title="Details" icon={<InfoCircledIcon />}>{inspector}</PanelDialog>}
        </div>}
        <div className={styles.workspaceToolbar} data-testid="workspace-toolbar">{toolbar}</div>
        <motion.div layoutScroll className={styles.workspaceContent} data-testid="workspace-content">{children}</motion.div>
        {footer && <footer className={styles.workspaceFooter}>{footer}</footer>}
      </main>
      {showInspector && <aside className={styles.workspaceInspector} aria-label="Inspector">{inspector}</aside>}
    </div>
  </div>;
}
