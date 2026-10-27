import styles from "@web/app/layout/app-main.module.css";

import type { ReactElement } from "react";

export function AppLoading({ page }: { page: "structure" | "rules" }): ReactElement {
  return <main className={styles.appLoading} role="status">
    Loading the {page === "structure" ? "repository structure explorer" : "rule catalog"}…
  </main>;
}
