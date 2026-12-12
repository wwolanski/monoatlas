import { Tabs, Tooltip } from "@radix-ui/themes";

import { SemanticMark } from "@explorer/shared/ui/components/architecture/architecture-visuals.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";
import { SectionHeading } from "@explorer/shared/ui/components/section-heading.js";

import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";

import type { SemanticIdentity } from "@monoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

interface ConfigurationPage {
  id: string;
  label: string;
  description: string;
  identity: SemanticIdentity;
}

const testsPage: ConfigurationPage = { id: "tests", label: "Tests", description: "Choose which files run together and how to check them.", identity: { icon: "check-circle", color: "violet" } };

export function ConfigurationTabs({ pages, includeTests = false, value, onChange, children }: {
  pages: ConfigurationPage[];
  includeTests?: boolean;
  value: string;
  onChange: (id: string) => void;
  children: (id: string) => ReactNode;
}): ReactElement {
  const categories = includeTests ? [...pages, testsPage] : pages;
  return <Tabs.Root className={styles["configuration-categories"]} orientation="horizontal" value={value} onValueChange={onChange}>
    <Tabs.List className={styles["configuration-rail"]} data-testid="configuration-rail" aria-label="Configuration categories">
      {categories.map(({ id, label, identity, description }) => <Tooltip content={description} side="bottom" key={id}>
        <Tabs.Trigger value={id} aria-label={label}>
          {id === "tests" ? <Entity kind="tests" size={27} /> : <SemanticMark className={`${styles["configuration-semantic-mark"]} ${styles["configuration-rail-semantic-mark"]}`} identity={identity} />}
          <span className={styles["configuration-tab-label"]}>{label}</span>
        </Tabs.Trigger>
      </Tooltip>)}
    </Tabs.List>
    {categories.map(({ id, label, description }) => <Tabs.Content className={styles["configuration-content"]} value={id} key={id}>
      {id !== "project" && id !== "tests" && <SectionHeading className={styles["configuration-category-heading"]} title={label} description={description} />}
      {id === value && children(id)}
    </Tabs.Content>)}
  </Tabs.Root>;
}
