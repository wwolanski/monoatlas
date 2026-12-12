import { structureIconName, structureIconTarget } from "@explorer/shared/ui/architecture/model/structure-icon-registry.js";
import { StructureIcon as Artwork } from "@explorer/shared/ui/components/architecture/structure-icon.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function StructureIcon({ node }: { node: ArchitectureReferenceNode }): ReactElement {
  const target = structureIconTarget(node);
  return <Artwork name={structureIconName(target)} kind={target.kind} size={19} className="structure-icon" />;
}
