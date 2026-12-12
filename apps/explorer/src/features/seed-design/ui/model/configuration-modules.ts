import { catalog, decisions, extensions } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";

export const moduleCards = new Map(Object.entries(catalog.modules).flatMap(([id, module]) => {
  const extension = extensions.find(([, definition]) => definition.module === id);
  const ownedDecisions = decisions.filter(([, definition]) => definition.module === id && definition.scope === module.scope);
  const hasProfile = Object.values(catalog.presets).some((preset) => preset.module === id);
  return extension || ownedDecisions.length || hasProfile ? [[id, { module, extension, ownedDecisions, hasProfile }] as const] : [];
}));
