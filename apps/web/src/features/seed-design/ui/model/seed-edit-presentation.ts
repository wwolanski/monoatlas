import { getSeedPresets } from "@monoatlas/analyzer/architecture";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { readableValue } from "@web/shared/ui/architecture/model/policy-effect-presentation.js";

import type { SeedDesignChange } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";

import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";

export function describeSeedEdit(change: SeedDesignChange | null): ArchitectureEdit | null {
  if (!change) return null;
  const { command, owner, before, after } = change;
  const fallback = { identity: { icon: "git-branch", color: "slate" }, owner: "repository" };
  switch (command.type) {
    case "decision": {
      const decision = catalog.decisions[command.id];
      const target = decision.scope === "repository" ? "repository" : owner;
      const value = (projection: typeof before): string => {
        const record = projection.project.references.flatMap((reference) => reference.decisionRecord)
          .find((entry) => entry.id === command.id && entry.owner === target);
        return record ? readableValue("", record.value, command.id) : "Not active";
      };
      return { label: decision.label, identity: decision.identity, owner: target, summary: `${value(before)} → ${value(after)}` };
    }
    case "extension": {
      const extension = catalog.extensions[command.id];
      return { label: extension.label, identity: extension.identity,
        owner: command.owner ?? (extension.scope === "repository" ? "repository" : "All features"),
        summary: command.enabled ? "Off → On" : "On → Off" };
    }
    case "preset": {
      const module = catalog.modules[command.module];
      const value = (projection: typeof before): string => {
        const preset = projection.design.architecture.features?.[owner]?.presets?.[command.module];
        return preset ? catalog.presets[command.module]?.options[preset.preset]?.label ?? preset.preset : "No profile";
      };
      return { label: `${module.label} profile`, identity: module.identity, owner, summary: `${value(before)} → ${value(after)}` };
    }
    case "seed-preset": return { ...fallback, label: "Seed preset", summary: `Applied ${getSeedPresets().find((preset) => command.id === preset.id || command.id === `${preset.id}@${preset.version}`)?.label ?? command.id}` };
    case "add-feature": return { ...fallback, label: "Add feature", owner: command.name.trim(), summary: `Added ${command.name.trim()}` };
    case "remove-feature": return { ...fallback, label: "Remove feature", owner: command.name, summary: `Removed ${command.name}` };
    case "rename-feature": return { ...fallback, label: "Rename feature", owner: command.name.trim(), summary: `${command.oldName} → ${command.name.trim()}` };
    case "application-identity": return { ...fallback, label: "Application identity", summary: `${Object.keys(before.design.applications)[0]} → ${Object.keys(after.design.applications)[0]}` };
    case "application-root": return { ...fallback, label: "Application root", summary: `${Object.values(before.design.applications)[0]?.root} → ${Object.values(after.design.applications)[0]?.root}` };
    case "root": return { ...fallback, label: "Packages directory", summary: command.enabled ? "Disabled → Enabled" : "Enabled → Disabled" };
    case "reset": return { ...fallback, label: "Reset configuration", summary: "Restored initial architecture choices" };
    case "storage": return { ...fallback, label: "Storage starter", owner: command.owner, summary: command.included ? "Excluded → Included" : "Included → Excluded" };
    case "starters": return { ...fallback, label: "Starter files", summary: command.included ? "Excluded → Included" : "Included → Excluded" };
    case "exclude": return { ...fallback, label: "Seed selection", owner: command.owner, summary: `${command.nodeId}: ${command.excluded ? "Included → Excluded" : "Excluded → Included"}` };
    case "example": return { ...fallback, label: "Example selection", owner: command.owner, summary: `${command.id}: ${command.included ? "Excluded → Included" : "Included → Excluded"}` };
    case "client-testing": return { ...fallback, label: "Application testing", summary: `${command.key}: ${command.value}` };
    case "client-testing-enabled": return { ...fallback, label: "Application testing", summary: command.enabled ? "Disabled → Enabled" : "Enabled → Disabled" };
    case "dismiss-notice":
    case "select-feature": return null;
  }
}
