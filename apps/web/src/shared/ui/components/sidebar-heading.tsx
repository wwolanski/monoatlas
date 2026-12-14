import { BookOpen, SlidersHorizontal, SquareTerminal } from "lucide-react";

import styles from "@web/shared/ui/components/sidebar-heading.module.css";

import type { Page } from "@web/shared/ui/navigation.types.js";
import type { ReactElement, ReactNode } from "react";

const headings = {
  structure: { icon: SlidersHorizontal, label: "Configuration" },
  rules: { icon: BookOpen, label: "Rule library" },
  operations: { icon: SquareTerminal, label: "Commands" },
};

export function SidebarHeading({ page, children }: { page: Page; children?: ReactNode }): ReactElement {
  const { icon: Icon, label } = headings[page];
  return <header className={styles.heading}><Icon aria-hidden="true" /><h1>{label}</h1>{children}</header>;
}
