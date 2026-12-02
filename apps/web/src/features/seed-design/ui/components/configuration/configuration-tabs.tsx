import { Tabs, Tooltip } from "@radix-ui/themes";


import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import { SectionHeading } from "@web/shared/ui/components/section-heading.js";

import styles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";

import type { SemanticIdentity } from "@repoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

interface ConfigurationPage {
  id: string;
  label: string;
  description: string;
  identity: SemanticIdentity;
  instruction?: string;
}

const testsPage: ConfigurationPage = { id: "tests", label: "Tests", description: "Test ownership, placement and suites for the selected scope.", identity: { icon: "check-circle", color: "violet" } };

export function ConfigurationTabs({ pages, includeTests = false, value, onChange, muted = false, children }: {
  pages: ConfigurationPage[];
  includeTests?: boolean;
  value: string;
  onChange: (id: string) => void;
  muted?: boolean;
  children: (id: string) => ReactNode;
}): ReactElement {
  const categories = includeTests ? [...pages, testsPage] : pages;
  return <Tabs.Root className={styles["configuration-categories"]} orientation="vertical" value={value} onValueChange={onChange}>
    <Tabs.List className={styles["configuration-rail"]} data-testid="configuration-rail" aria-label="Configuration categories" inert={muted} data-policy-muted={muted}>
      {categories.map(({ id, label, identity }) => <Tooltip content={label} side="right" key={id}>
        <Tabs.Trigger value={id} aria-label={label}>
          <SemanticMark className={`${styles["configuration-semantic-mark"]} ${styles["configuration-rail-semantic-mark"]}`} identity={identity} />
        </Tabs.Trigger>
      </Tooltip>)}
    </Tabs.List>
    {categories.map(({ id, label, description, instruction }) => <Tabs.Content className={styles["configuration-content"]} value={id} key={id}>
      <SectionHeading className={styles["configuration-category-heading"]} title={label} description={description} instruction={instruction} data-policy-muted={muted} />
      {id === value && children(id)}
    </Tabs.Content>)}
  </Tabs.Root>;
}
