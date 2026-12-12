import { workspaceRoutes } from "@monoatlas/workspace-routes";
import { BookOpen, GraduationCap, SquareTerminal } from "lucide-react";

import styles from "@explorer/shared/ui/components/navigation.module.css";

import type { ReactElement, ReactNode } from "react";

declare const __MONOATLAS_VERSION__: string;

const destinations = [
  { id: "learn", href: workspaceRoutes.structure + "?mode=learn", icon: GraduationCap, label: "Learn" },
  { id: "rules", href: workspaceRoutes.rules, icon: BookOpen, label: "Rule library" },
  { id: "operations", href: workspaceRoutes.operations, icon: SquareTerminal, label: "Operations" },
] as const;

export function Navigation({ page, project, children }: { project?: ReactNode; page: typeof destinations[number]["id"]; children?: ReactNode }): ReactElement {
  return <header className={styles.bar}>
    <a className={styles.brand} href={workspaceRoutes.structure} aria-label="MonoAtlas home" title={`MonoAtlas v${__MONOATLAS_VERSION__}`}>
      <svg viewBox="0 0 34 34" aria-hidden="true">
        <path d="M2 23 17 31 32 23M2 16.5 17 24.5 32 16.5" fill="none" stroke="#6056ce" strokeWidth="3.5" strokeLinejoin="round" />
        <path d="m1 10 16-8 16 8-16 8z" fill="#6056ce" /></svg>MonoAtlas</a>
    {project && <div className={styles.project}>{project}</div>}
    <nav aria-label="Main navigation">
      {destinations.map(({ id, href, icon: Icon, label }) => <a key={id} href={href} aria-current={page === id ? "page" : undefined}>
        <Icon size={17} />{label}</a>)}
    </nav>
    <div className={styles.actions}>{children}</div>
  </header>;
}
