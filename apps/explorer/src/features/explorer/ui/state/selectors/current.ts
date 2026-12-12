import { isArchitectureDecisionVisible } from "@monoatlas/analyzer/architecture";

import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { packageSettings, serverSettings } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";

import type { ExplorerRuntime } from "@explorer/features/explorer/ui/state/store/store.types.js";

export function selectCurrent(project: ExplorerRuntime["project"], feature: string, inspection?: ExplorerRuntime["repository"]["inspection"]): Array<{ id: string; label: string; owner: string; kind: string }> {
  const settings = inspection?.profile?.id === "node-server" ? serverSettings : inspection?.packageId ? packageSettings : null;
  if (settings) return Object.entries(settings).map(([id, label]) => ({ id, label, owner: "repository", kind: "setting" }));
  const reference = project.references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === feature)) ?? project.references[0];
  if (!reference) return [];
  return [
    ...reference.extensionRecord.map(({ id, owner }) => ({ id, owner, label: catalog.extensions[id].label, kind: "extension" })),
    ...reference.decisionRecord.filter(({ active, id }) => active && isArchitectureDecisionVisible(reference, id))
      .map(({ id, owner }) => ({ id, owner, label: catalog.decisions[id].label +
        (catalog.modules[catalog.decisions[id].module].state?.subscriptionDecision === id ? " · " + catalog.modules[catalog.decisions[id].module].label : ""), kind: "decision" })),
  ];
}
