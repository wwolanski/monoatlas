import { structureIconName, structureIconSource } from "@web/shared/ui/architecture/model/structure-icon-registry.js";
import { workspaceStyle } from "@web/shared/ui/architecture/model/workspace-presentation.js";

import type { StructureIconName, StructureIconTarget } from "@web/shared/ui/architecture/model/structure-icons.types.js";
import type { ReactElement } from "react";

interface StructureIconProps {
  name: StructureIconName;
  target: StructureIconTarget;
  size?: number;
  className?: string;
}

export function StructureIcon({ name, target, size = 18, className }: StructureIconProps): ReactElement {
  const { kind } = target;
  const workspace = target.kind === "folder" ? workspaceStyle(target.folder) : undefined;
  if (workspace && name === structureIconName(target)) {
    const Icon = workspace.icon;
    return <Icon size={size} className={className} aria-hidden="true" data-folder-icon={name}
      data-tone={workspace.tone} color="var(--accent)" />;
  }
  return <img src={structureIconSource(name)} width={size} height={size} className={className} alt=""
    data-folder-icon={kind === "folder" ? name : undefined} data-file-icon={kind === "file" ? name : undefined} />;
}
