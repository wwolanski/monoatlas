import { Braces, FileCode2, FolderTree, Layers, Package, Route, ScanSearch, ShieldCheck, TestTube2, Workflow } from "lucide-react";

import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";
import styles from "@web/features/registry/ui/components/registry-page.module.css";
import { ruleColor } from "@web/features/registry/ui/model/registry-colors.js";

import type { ReactElement } from "react";

const CATEGORY_ICONS = {
  architecture: Layers,
  project: FolderTree,
  quality: ShieldCheck,
  "relative-imports": Route,
  types: Braces,
  typescript: FileCode2,
  tests: TestTube2,
  xstate: Workflow,
};
const RULE_ICONS = { DEAD: ScanSearch, DEPS: Package, TYPECHECK: FileCode2 };

export function RuleIcon({ row }: { row: RegistryRow }): ReactElement {
  const Icon = RULE_ICONS[row.prefix as keyof typeof RULE_ICONS]
    ?? CATEGORY_ICONS[row.directory as keyof typeof CATEGORY_ICONS]
    ?? ShieldCheck;
  const color = ruleColor(row);
  return <span data-testid="rule-identity-icon" className={styles["rule-identity-icon"]} data-color={color} aria-hidden="true"
    style={{ color: `var(--${color}-11)`, backgroundColor: `var(--${color}-3)` }}>
    <Icon size={22} strokeWidth={1.75} />
  </span>;
}
