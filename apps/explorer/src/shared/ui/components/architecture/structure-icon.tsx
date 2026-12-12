import { structureIconSource } from "@explorer/shared/ui/architecture/model/structure-icon-registry.js";

import type { StructureIconName, StructureIconTarget } from "@explorer/shared/ui/architecture/model/structure-icons.types.js";
import type { ReactElement } from "react";

interface StructureIconProps {
  name: StructureIconName;
  kind: StructureIconTarget["kind"];
  size?: number;
  className?: string;
}

export function StructureIcon({ name, kind, size = 18, className }: StructureIconProps): ReactElement {
  return <img src={structureIconSource(name)} width={size} height={size} className={className} alt=""
    data-folder-icon={kind === "folder" ? name : undefined} data-file-icon={kind === "file" ? name : undefined} />;
}
