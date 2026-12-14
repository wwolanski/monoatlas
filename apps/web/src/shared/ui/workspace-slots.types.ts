import type { ReactNode } from "react";

export interface WorkspaceSlots {
  sidebar: ReactNode;
  toolbar: ReactNode;
  inspector: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export interface LearnWorkspaceSlots extends WorkspaceSlots {
  inspectorVisible: boolean;
  onInspectorVisibilityChange: (visible: boolean) => void;
  onSelect: (path: string) => void;
}
