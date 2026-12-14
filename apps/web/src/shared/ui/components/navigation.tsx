import { workspaceRoutes } from "@monoatlas/workspace-routes";
import { BookOpen, FolderTree, SquareTerminal } from "lucide-react";

import styles from "@web/shared/ui/components/navigation.module.css";

import type { ReactElement, ReactNode } from "react";

declare const __MONOATLAS_VERSION__: string;

const destinations = [
  { id: "structure", href: workspaceRoutes.structure, icon: FolderTree, label: "Structure" },
  { id: "rules", href: workspaceRoutes.rules, icon: BookOpen, label: "Rule library" },
  { id: "operations", href: workspaceRoutes.operations, icon: SquareTerminal, label: "Operations" },
] as const;

export function Navigation({ page, project, children }: { project?: ReactNode; page: typeof destinations[number]["id"]; children?: ReactNode }): ReactElement {
  return <header className={styles.bar}>
    <a className={styles.brand} href={workspaceRoutes.structure} aria-label="MonoAtlas home" title={`MonoAtlas v${__MONOATLAS_VERSION__}`}>
      <img src="/monoatlas.png" alt="" />MonoAtlas</a>
    {project && <div className={styles.project}>{project}</div>}
    <nav aria-label="Main navigation">
      {destinations.map(({ id, href, icon: Icon, label }) => <a key={id} href={href} aria-current={page === id ? "page" : undefined}>
        <Icon size={17} />{label}</a>)}
    </nav>
    <div className={styles.actions}>{children}</div>
  </header>;
}
