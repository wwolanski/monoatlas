import { Skeleton } from "@radix-ui/themes";

import { SidebarHeading } from "@web/shared/ui/components/sidebar-heading.js";
import styles from "@web/shared/ui/components/workspace-layout.module.css";

import type { Page } from "@web/shared/ui/navigation.types.js";
import type { ReactElement } from "react";

export function WorkspaceLoading({ page }: { page: Page }): ReactElement {
  return <div className={styles.loading} data-page={page} role="status" aria-label="Loading workspace" aria-busy="true">
    <div><SidebarHeading page={page} /><Skeleton height="36px" />
      {Array.from({ length: 10 }, (_, index) => <Skeleton key={index} width="72%" height="14px" />)}</div>
    <div><Skeleton width="55%" height="20px" />
      {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} height="48px" />)}</div>
    <div><Skeleton width="60%" height="18px" /><Skeleton height="72px" /><Skeleton height="128px" /></div>
  </div>;
}
