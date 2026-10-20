import { Cross2Icon, FileTextIcon, InfoCircledIcon, MixerHorizontalIcon, StackIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton } from "@radix-ui/themes";
import { motion } from "motion/react";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";

interface PanelDialogProps { title: string; children: ReactNode; icon: ReactNode; }
interface AppShellProps extends WorkspaceSlots { page: "structure" | "rules"; }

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
    <Dialog.Content className="panel-dialog" maxWidth="420px">
      <div className="dialog-heading"><Dialog.Title>{title}</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label={`Close ${title}`}><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description className="sr-only">{title === "Details" ? "Information about the selected item." : "Adjust your workspace view."}</Dialog.Description>
      {children}
    </Dialog.Content>
  </Dialog.Root>;
}

export function AppShell({ page, sidebar, toolbar, inspector, children, footer }: AppShellProps): ReactElement {
  const showSidebar = useMediaQuery("(min-width: 860px)");
  const showInspector = useMediaQuery("(min-width: 1180px)");
  const sidebarLabel = page === "structure" ? "Configuration" : "Filters";
  return <div className={`app-shell page-${page}`}>
    <header className="app-topbar">
      <a className="app-brand" href="./structure.html" aria-label="RepoAtlas home"><span className="brand-symbol"><StackIcon /></span><span>RepoAtlas<span className="brand-dot">.</span></span></a>
      <span className="topbar-divider" />
      <nav className="app-nav" aria-label="Main navigation">
        <a href="./structure.html" aria-current={page === "structure" ? "page" : undefined}><StackIcon />Structure</a>
        <a href="./index.html" aria-current={page === "rules" ? "page" : undefined}><FileTextIcon />Rules</a>
      </nav>
      <div className="topbar-end"><span className="local-indicator" /><span>Architecture workspace</span></div>
    </header>
    <div className={`workspace-grid${showSidebar ? " has-sidebar" : ""}${showInspector ? " has-inspector" : ""}`}>
      {showSidebar && <aside className="workspace-sidebar" aria-label={sidebarLabel}>{sidebar}</aside>}
      <main className="workspace-main" aria-label={page === "structure" ? "Repository explorer" : "Rule catalog"}>
        {(!showSidebar || !showInspector) && <div className="mobile-panel-controls">
          {!showSidebar && <PanelDialog title={sidebarLabel} icon={<MixerHorizontalIcon />}>{sidebar}</PanelDialog>}
          {!showInspector && <PanelDialog title="Details" icon={<InfoCircledIcon />}>{inspector}</PanelDialog>}
        </div>}
        <div className="workspace-toolbar">{toolbar}</div>
        <motion.div layoutScroll className="workspace-content">{children}</motion.div>
        {footer && <footer className="workspace-footer">{footer}</footer>}
      </main>
      {showInspector && <aside className="workspace-inspector" aria-label="Inspector">{inspector}</aside>}
    </div>
  </div>;
}
