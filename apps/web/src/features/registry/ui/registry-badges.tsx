import { Badge } from "@radix-ui/themes";
import { type ReactElement } from "react";

import type { RegistryRow, RuleSeverity } from "@web/features/registry/domain/registry.types.js";
import { CATEGORY_COLORS } from "@web/features/registry/ui/model/registry-colors.js";
import type { RegistryColor } from "@web/features/registry/ui/model/registry-colors.types.js";

export function CategoryBadge({ row }: { row: RegistryRow }): ReactElement {
  return <Badge size="1" variant="soft" color={CATEGORY_COLORS[row.directory] ?? "gray"} className="registry-card-category">{row.category}</Badge>;
}

export function EntryKindBadge({ row }: { row: RegistryRow }): ReactElement | null {
  return row.kind === "project-validation" ? <Badge size="1" variant="outline">Project validation</Badge> : null;
}

export function RuleTags({ row }: { row: RegistryRow }): ReactElement {
  return (
    <span className="registry-tags">
      <CategoryBadge row={row} />
      <EntryKindBadge row={row} />
      {row.packageRule ? <Badge size="1" variant="soft" color="iris">Packages</Badge> : null}
      {row.capability ? <Badge size="1" variant="outline">{row.capability}</Badge> : null}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: RuleSeverity }): ReactElement {
  const colors: Record<RuleSeverity, RegistryColor> = { error: "red", warning: "amber", info: "blue" };
  return <Badge size="1" variant="soft" color={colors[severity] ?? "gray"}>{severity}</Badge>;
}
