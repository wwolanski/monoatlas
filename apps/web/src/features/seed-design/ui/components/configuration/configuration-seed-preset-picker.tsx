import { getSeedPresets } from "@repoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";

const presets = getSeedPresets();

export function ConfigurationSeedPresetPicker({ applySeedPreset }: Pick<ConfigurationProps, "applySeedPreset">): ReactElement {
  const [selectedId, setSelectedId] = useState("");
  const selected = presets.find((preset) => `${preset.id}@${preset.version}` === selectedId);

  return <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["seed-preset-picker"]}`}>
    <h3 className={layoutStyles["configuration-section-label"]}>REPOSITORY SEED PRESET</h3>
    <label className={layoutStyles["configuration-field"]}>
      <span className={layoutStyles["configuration-field-label"]}>Repository seed preset</span>
      <select aria-label="Repository seed preset" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
        <option value="">Choose a repository recipe</option>
        {presets.map((preset) => <option key={preset.id} value={`${preset.id}@${preset.version}`}>{preset.label} · {preset.id}@{preset.version}</option>)}
      </select>
    </label>
    {selected && <p className={`field-hint ${layoutStyles["seed-preset-description"]}`}>{selected.description}</p>}
    <p className={layoutStyles["configuration-field-hint"]}>Applying replaces the local architecture, feature owners and example selections with expanded choices. The React application identity, root and testing settings stay in place. You can edit the choices afterward; Feature architecture presets remain local to the active feature.</p>
    <button type="button" className={`${layoutStyles["seed-preset-apply"]}`} disabled={!selected} onClick={() => { if (selected) applySeedPreset(selectedId); }}>Apply seed preset</button>
  </section>;
}
