import { getSeedPresets } from "@monoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import layoutStyles from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@explorer/features/seed-design/ui/components/configuration/configuration-panel.types.js";

const presets = getSeedPresets();

export function ConfigurationSeedPresetPicker({ applySeedPreset }: Pick<ConfigurationProps, "applySeedPreset">): ReactElement {
  const [selectedId, setSelectedId] = useState("");
  const selected = presets.find((preset) => `${preset.id}@${preset.version}` === selectedId);

  return <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["seed-preset-picker"]}`}>
    <h3 className={layoutStyles["configuration-section-label"]}>Application recipe</h3>
    <label className={layoutStyles["configuration-field"]}>
      <span className={layoutStyles["configuration-field-label"]}>React application recipe</span>
      <select aria-label="React application recipe" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
        <option value="">Choose an application recipe</option>
        {presets.map((preset) => <option key={preset.id} value={`${preset.id}@${preset.version}`}>{preset.label} · {preset.id}@{preset.version}</option>)}
      </select>
    </label>
    {selected && <p className={`${layoutStyles["configuration-field-hint"]} ${layoutStyles["seed-preset-description"]}`}>{selected.description}</p>}
    <p className={layoutStyles["configuration-field-hint"]}>Applying a recipe replaces the selected application’s feature choices and example selections.</p>
    <button type="button" className={`${layoutStyles["seed-preset-apply"]}`} disabled={!selected} onClick={() => { if (selected) applySeedPreset(selectedId); }}>Apply application recipe</button>
  </section>;
}
