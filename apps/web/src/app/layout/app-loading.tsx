import styles from "@web/app/layout/app-main.module.css";

import type { ReactElement } from "react";

export function AppLoading({ label }: { label: string }): ReactElement {
  return <main className={styles.appLoading} role="status">Loading {label.toLowerCase()}…</main>;
}
