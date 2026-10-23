import { getSeedPresets } from "@repoatlas/analyzer/architecture";
import { useState, type ReactElement } from "react";

import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";

const presets = getSeedPresets();

export function ConfigurationSeedPresetPicker({ applySeedPreset }: Pick<ConfigurationProps, "applySeedPreset">): ReactElement {
  const [selectedId, setSelectedId] = useState("");
  const selected = presets.find((preset) => `${preset.id}@${preset.version}` === selectedId);

  return <section className="config-section seed-preset-picker">
    <h3 className="section-label">REPOSITORY SEED PRESET</h3>
    <label className="field">
      <span className="field-label">Repository seed preset</span>
      <select aria-label="Repository seed preset" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
        <option value="">Choose a repository recipe</option>
        {presets.map((preset) => <option key={preset.id} value={`${preset.id}@${preset.version}`}>{preset.label} · {preset.id}@{preset.version}</option>)}
      </select>
    </label>
    {selected && <p className="field-hint seed-preset-description">{selected.description}</p>}
    <p className="field-hint">Applying replaces the local architecture, feature owners and example selections with expanded choices. The React application identity, root and testing settings stay in place. You can edit the choices afterward; Feature architecture presets remain local to the active feature.</p>
    <button type="button" className="seed-preset-apply" disabled={!selected} onClick={() => { if (selected) applySeedPreset(selectedId); }}>Apply seed preset</button>
  </section>;
}
