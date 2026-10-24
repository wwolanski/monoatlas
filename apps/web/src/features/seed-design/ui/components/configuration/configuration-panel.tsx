import { ResetIcon } from "@radix-ui/react-icons";
import { IconButton, Tabs, Tooltip } from "@radix-ui/themes";
import { clientTestingCatalog } from "@repoatlas/analyzer/architecture";
import { useEffect, useState, type ReactElement } from "react";

import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";
import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { PanelHeading } from "@web/shared/ui/fields.js";

import { ConfigurationModules } from "@web/features/seed-design/ui/components/configuration/configuration-modules.js";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationPolicyChanges } from "@web/features/seed-design/ui/components/configuration/configuration-policy-changes.js";
import { ConfigurationProject } from "@web/features/seed-design/ui/components/configuration/configuration-project.js";
import { ConfigurationSeedPresetPicker } from "@web/features/seed-design/ui/components/configuration/configuration-seed-preset-picker.js";
import { ConfigurationSeed, ConfigurationStarters } from "@web/features/seed-design/ui/components/configuration/configuration-starters.js";
import { ConfigurationTests } from "@web/features/seed-design/ui/components/configuration/configuration-tests.js";

export function Configuration(props: ConfigurationProps): ReactElement {
  const [category, setCategory] = useState("project");
  const categories = Object.entries(catalog.configurationCategories);
  const [lastTarget, setLastTarget] = useState(props.configurationTarget);
  if (lastTarget !== props.configurationTarget) {
    setLastTarget(props.configurationTarget);
    const module = props.configurationTarget ? catalog.decisions[props.configurationTarget.decisionId]?.module : undefined;
    const categoryId = Object.entries(catalog.configurationCategories).find(([, definition]) => module && definition.modules.includes(module))?.[0];
    if (categoryId) setCategory(categoryId);
  }
  useEffect(() => {
    const target = props.configurationTarget;
    if (!target) return;
    const element = document.querySelector<HTMLElement>(`[data-decision-id="${CSS.escape(target.decisionId)}"]`);
    (element?.querySelector<HTMLElement>('[role="combobox"]') ?? element)?.focus();
    element?.scrollIntoView({ block: "nearest" });
  }, [category, props.configurationTarget]);
  return <div className="configuration-shell">
    <PanelHeading eyebrow="WORKSPACE" title="Configuration"><Tooltip content="Reset configuration"><IconButton size="1" variant="ghost" color="gray" aria-label="Reset configuration" onClick={() => { props.reset(); setCategory("project"); }}><ResetIcon /></IconButton></Tooltip></PanelHeading>
    <label className="configuration-owner"><span>Active feature</span><select aria-label="Active feature" value={props.featureName} onChange={(event) => props.selectFeatureName(event.target.value)}>{props.featureNames.map((name) => <option key={name} value={name}>{name || "Unnamed feature"}</option>)}</select></label>
    {props.selectionNotice && <p className="configuration-notice" role="status">{props.selectionNotice} <button type="button" onClick={props.clearSelectionNotice}>Dismiss</button></p>}
    {!props.valid && category !== "project" && <button className="configuration-error" onClick={() => setCategory("project")}>Fix the project configuration in Project to export this design.</button>}
    <Tabs.Root className="configuration-categories" orientation="vertical" value={category} onValueChange={setCategory}>
      <Tabs.List className="configuration-rail" aria-label="Configuration categories">
        {categories.map(([id, definition]) => <Tooltip content={definition.label} side="right" key={id}><Tabs.Trigger className="configuration-category" value={id} aria-label={definition.label}><SemanticMark identity={definition.identity} /><span className="sr-only">{definition.label}</span></Tabs.Trigger></Tooltip>)}
        <Tooltip content={clientTestingCatalog.label} side="right"><Tabs.Trigger className="configuration-category" value="tests" aria-label={clientTestingCatalog.label}><SemanticMark identity={{ icon: clientTestingCatalog.identity.icon, color: clientTestingCatalog.identity.accent }} /><span className="sr-only">{clientTestingCatalog.label}</span></Tabs.Trigger></Tooltip>
      </Tabs.List>
      {categories.map(([id, definition]) => <Tabs.Content className="configuration-content" value={id} key={id}>
        <header className="configuration-category-heading"><h3>{definition.label}</h3><p>{definition.description}</p></header>
        {props.policyComparison && <ConfigurationPolicyChanges comparison={props.policyComparison} />}
        {id === "project" && <ConfigurationProject {...props} />}
        {id === "project" && <ConfigurationStarters {...props} />}
        {id === "seed" && <ConfigurationSeedPresetPicker applySeedPreset={props.applySeedPreset} />}
        {definition.modules.length > 0 && <ConfigurationModules {...props} moduleIds={definition.modules} />}
        {id === "seed" && <ConfigurationSeed {...props} />}
        <p className="configuration-footer">Changes update the preview. Export the design when ready.</p>
      </Tabs.Content>)}
      <Tabs.Content className="configuration-content" value="tests"><header className="configuration-category-heading"><h3>{clientTestingCatalog.label}</h3><p>{clientTestingCatalog.description}</p></header>{props.policyComparison && <ConfigurationPolicyChanges comparison={props.policyComparison} />}<ConfigurationTests {...props} /><p className="configuration-footer">Changes update the preview. Export the design when ready.</p></Tabs.Content>
    </Tabs.Root>
  </div>;
}
