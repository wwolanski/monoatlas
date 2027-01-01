import { BookOpen, FolderTree, SquareTerminal } from "lucide-react";
import { createContext, useContext, useLayoutEffect, useMemo, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

import styles from "@web/shared/ui/components/navigation.module.css";
import { navigate } from "@web/shared/ui/navigation.js";
import { webRoutes } from "@web/shared/ui/routes.js";

import type { Page } from "@web/shared/ui/navigation.types.js";
import type { ReactElement, ReactNode } from "react";

declare const __MONOATLAS_VERSION__: string;

const destinations = [
  { id: "structure", href: webRoutes.structure, icon: FolderTree, label: "Structure" },
  { id: "rules", href: webRoutes.rules, icon: BookOpen, label: "Rule library" },
  { id: "operations", href: webRoutes.operations, icon: SquareTerminal, label: "Operations" },
] as const;

const Slots = createContext<{ project: HTMLDivElement; actions: HTMLDivElement } | null>(null);

function followLink(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element && event.target.closest("a");
  if (!link || link.target || link.hasAttribute("download") || link.origin !== location.origin || link.hash) return;
  if (!destinations.some(({ href }) => href === link.pathname)) return;
  event.preventDefault();
  if (link.pathname !== location.pathname) navigate(link.href);
}

export function NavigationFrame({ page, children }: { page: Page; children: ReactNode }): ReactElement {
  const [project, setProject] = useState<HTMLDivElement | null>(null);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const slots = useMemo(() => project && actions ? { project, actions } : null, [project, actions]);
  useLayoutEffect(() => {
    document.title = "MonoAtlas · " + destinations.find(({ id }) => id === page)?.label;
  }, [page]);
  return <div className={styles.frame} onClick={followLink}>
    <header className={styles.bar}>
      <a className={styles.brand} href={webRoutes.structure} aria-label="MonoAtlas home" title={__MONOATLAS_VERSION__ ? `MonoAtlas v${__MONOATLAS_VERSION__}` : "MonoAtlas"}>
        <img src={import.meta.env.BASE_URL + "monoatlas.png"} alt="" />MonoAtlas</a>
      <nav aria-label="Main navigation">
        {destinations.map(({ id, href, icon: Icon, label }) => <a key={id} href={href} aria-current={page === id ? "page" : undefined}>
          <Icon size={17} />{label}</a>)}
      </nav>
      <div className={styles.project} ref={setProject} />
      <div className={styles.actions} ref={setActions} />
    </header>
    {slots && <Slots value={slots}>{children}</Slots>}
  </div>;
}

export function Navigation({ project, children }: { project?: ReactNode; children?: ReactNode }): ReactElement | null {
  const slots = useContext(Slots);
  if (!slots) return null;
  return <>
    {project && createPortal(project, slots.project)}
    {children && createPortal(children, slots.actions)}
  </>;
}
