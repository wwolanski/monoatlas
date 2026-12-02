import styles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";

import type { ReactElement } from "react";

interface ConfigurationUnitSwitcherProps {
  kind: "feature" | "module";
  names: readonly string[];
  active: string;
  onChange: (name: string) => void;
  muted?: boolean;
  disabled?: boolean;
}

export function ConfigurationUnitSwitcher({ kind, names, active, onChange, muted = false, disabled }: ConfigurationUnitSwitcherProps): ReactElement {
  return <label className={styles["configuration-owner"]} inert={muted} data-policy-muted={muted}>
    <span>{kind === "module" ? "Module" : "Feature"}</span>
    <select aria-label={`Active ${kind}`} value={active} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {names.map((name) => <option key={name} value={name}>{name || "Unnamed feature"}</option>)}
    </select>
  </label>;
}
