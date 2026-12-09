import { Cross2Icon, InfoCircledIcon, MixerHorizontalIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, Tooltip } from "@radix-ui/themes";
import { BookOpenCheck, FolderTree, PanelRightClose, PanelRightOpen, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from "react";

import styles from "@web/app/layout/app-shell.module.css";
import logo from "@web/app/layout/monoatlas-logo.png";
import { workspacePages } from "@web/app/layout/workspace-pages.js";

import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";

declare const __REPOATLAS_VERSION__: string;

interface PanelDialogProps { title: string; children: ReactNode; icon: ReactNode; }
interface AppShellProps extends WorkspaceSlots { page: keyof typeof workspacePages; topbarActions?: ReactNode; ContentContainer?: "div" | ComponentType<{ className: string; children: ReactNode }>; }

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
  const designPanel = title === workspacePages.structure.sidebar;
  const content = useRef<HTMLDivElement>(null);
  return <Dialog.Root>
    <Dialog.Trigger><Button variant="soft" color="gray" size="2">{icon}{title}</Button></Dialog.Trigger>
    <Dialog.Content ref={content} className={styles.panelDialog} data-design-panel={designPanel} maxWidth={designPanel ? "540px" : "460px"}
      onEscapeKeyDown={(event) => {
        if (event.defaultPrevented) return;
        const back = content.current?.querySelector<HTMLButtonElement>("[data-panel-back]");
        if (back) {
          event.preventDefault();
          back.click();
        }
      }}>
      <div className={styles.dialogHeading}><Dialog.Title>{title}</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label={`Close ${title}`}><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description className={styles.visuallyHidden}>{title === "Details" ? "Information about the selected item." : "Adjust your workspace view."}</Dialog.Description>
      <div className={styles.panelBody}>{children}</div>
    </Dialog.Content>
  </Dialog.Root>;
}

export function AppShell({ page, sidebar, toolbar, inspector, children, footer, styleClassName, topbarActions, ContentContainer = "div" }: AppShellProps): ReactElement {
  const showSidebar = useMediaQuery("(min-width: 860px)") && sidebar != null;
  const inspectorFits = useMediaQuery("(min-width: 1180px)") && inspector != null;
  const [inspectorExpanded, setInspectorExpanded] = useState(true);
  const showInspector = inspectorFits && inspectorExpanded;
  const inspectorAction = inspectorExpanded ? "Hide inspector" : "Show inspector";
  const current = workspacePages[page];
  return <div className={[styles.appShell, page === "structure" ? styles.structureLayout : "", styleClassName ?? ""].filter(Boolean).join(" ")}>
    <a className={styles.skipLink} href="#workspace-main">Skip to workspace</a>
    <header className={styles.appTopbar}>
      <a className={styles.appBrand} href={workspacePages.structure.href} aria-label="MonoAtlas home" aria-describedby="monoatlas-version">
        <img className={styles.brandSymbol} src={logo} alt="" width="42" height="21" />
        <span>Mono<span className={styles.brandAtlas}>Atlas</span></span>
        <span id="monoatlas-version" className={styles.brandVersion}>v{__REPOATLAS_VERSION__}</span>
      </a>
      <span className={styles.topbarDivider} />
      <nav className={styles.appNav} aria-label="Main navigation">
        <a href={workspacePages.structure.href} aria-current={page === "structure" ? "page" : undefined}><FolderTree aria-hidden="true" />{workspacePages.structure.label}</a>
        <a href={workspacePages.rules.href} aria-current={page === "rules" ? "page" : undefined}><BookOpenCheck aria-hidden="true" />{workspacePages.rules.label}</a>
        <a href={workspacePages.operations.href} aria-current={page === "operations" ? "page" : undefined}><SquareTerminal aria-hidden="true" />{workspacePages.operations.label}</a>
      </nav>
      <div className={styles.topbarEnd}>
        {topbarActions}
        {inspectorFits && <Tooltip content={inspectorExpanded ? "Hide the detail panel for a wider workspace" : "Show details for the selected item"}>
          <IconButton size="2" variant="soft" color="gray" aria-label={inspectorAction}
            aria-expanded={inspectorExpanded} onClick={() => setInspectorExpanded(!inspectorExpanded)}>
            {inspectorExpanded ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </IconButton>
        </Tooltip>}
      </div>
    </header>
    <div className={[styles.workspaceGrid, showSidebar ? styles.hasSidebar : "", showInspector ? styles.hasInspector : ""].filter(Boolean).join(" ")}>
      {showSidebar && <aside className={styles.workspaceSidebar} aria-label={current.sidebar}>{sidebar}</aside>}
      <main id="workspace-main" tabIndex={-1} className={styles.workspaceMain} aria-label={current.main}>
        {((sidebar != null && !showSidebar) || (inspector != null && !inspectorFits)) && <div className={styles.mobilePanelControls}>
          {sidebar != null && !showSidebar && <PanelDialog title={current.sidebar} icon={<MixerHorizontalIcon />}>{sidebar}</PanelDialog>}
          {inspector != null && !inspectorFits && <PanelDialog title="Details" icon={<InfoCircledIcon />}>{inspector}</PanelDialog>}
        </div>}
        {toolbar != null && <div className={styles.workspaceToolbar} data-testid="workspace-toolbar">{toolbar}</div>}
        <ContentContainer className={styles.workspaceContent} data-testid="workspace-content">{children}</ContentContainer>
        {footer && <footer className={styles.workspaceFooter}>{footer}</footer>}
      </main>
      {inspectorFits && <aside hidden={!showInspector} className={styles.workspaceInspector} aria-label="Inspector">{inspector}</aside>}
    </div>
  </div>;
}
