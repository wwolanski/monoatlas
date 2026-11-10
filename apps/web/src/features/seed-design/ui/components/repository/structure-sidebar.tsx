import { PanelHeading } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/repository/structure-workspace.module.css";

import type { ReactElement, ReactNode } from "react";


interface StructureSidebarProps { scopeControl: ReactNode; children: ReactNode; client: boolean; disabled: boolean; }

export function StructureSidebar({ scopeControl, children, client, disabled }: StructureSidebarProps): ReactElement {
  return <div className={styles.sidebar}>
    {client ? <div className={styles.clientEditor}>{children}</div> : <><PanelHeading eyebrow="WORKSPACE" title="Configuration" />{scopeControl}<fieldset className={styles.ownerEditor} disabled={disabled}>{children}</fieldset></>}
  </div>;
}
