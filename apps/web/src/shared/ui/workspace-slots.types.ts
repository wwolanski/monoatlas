import type { ReactNode } from "react";

export interface WorkspaceSlots {
  sidebar: ReactNode;
  toolbar: ReactNode;
  inspector: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}
