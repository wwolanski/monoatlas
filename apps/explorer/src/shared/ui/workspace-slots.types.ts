import type { ReactNode } from "react";

export interface WorkspaceSlots {
  sidebar: ReactNode;
  toolbar: ReactNode;
  inspector: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** CSS Module root supplied by the page owner for its shell-level layout styles. */
  styleClassName?: string;
}

export interface LearnWorkspaceSlots extends WorkspaceSlots {
  inspectorVisible: boolean;
  onInspectorVisibilityChange: (visible: boolean) => void;
  onSelect: (path: string) => void;
}
