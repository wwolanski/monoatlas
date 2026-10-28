import { architectureDecisionCatalog as catalog, clientTestingCatalog } from "@repoatlas/analyzer/architecture";

import { architectureFromConfiguration, createSeedDocument, createSeedDocumentFromPreset } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { setSeedDecision, setSeedExtension } from "@web/features/seed-design/domain/seed-configuration.js";
import type { SeedConfiguration } from "@web/features/seed-design/domain/seed-configuration.types.js";
import type { SeedDocument, SeedEdit } from "@web/features/seed-design/domain/seed-document.types.js";
import { reconcileSeedSelections } from "@web/features/seed-design/domain/seed-selection-reconciliation.js";

const reservedNames = new Set(["__proto__", "constructor", "prototype", "repository", "feature-template"]);
const validName = (name: string): boolean => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name) && !reservedNames.has(name);

function configure(document: SeedDocument, configuration: SeedConfiguration): SeedDocument {
  const reconciled = reconcileSeedSelections(architectureFromConfiguration(configuration), document.featureNames,
    document.selection);
  const notices: string[] = [];
  if (reconciled.removed.length) notices.push(`Removed unavailable example${reconciled.removed.length === 1 ? "" : "s"}: ${reconciled.removed.join(", ")}. You can add ${reconciled.removed.length === 1 ? "it" : "them"} again when the selected state choices support ${reconciled.removed.length === 1 ? "it" : "them"}.`);
  return { ...document, configuration, selection: reconciled.selection, selectionNotice: notices.join(" ") || null };
}

/** One edit updates names, local choices and seed selections atomically. */
export function editSeedDesign(document: SeedDocument, edit: SeedEdit): SeedDocument {
  switch (edit.type) {
    case "reset": return createSeedDocument();
    case "seed-preset": return createSeedDocumentFromPreset(edit.id, document);
    case "dismiss-notice": return { ...document, selectionNotice: null };
    case "select-feature": return document.featureNames.includes(edit.name) ? { ...document, activeFeatureName: edit.name } : document;
    case "add-feature": {
      const name = edit.name.trim();
      return validName(name) && !document.featureNames.includes(name)
        ? { ...document, featureNames: [...document.featureNames, name], activeFeatureName: name } : document;
    }
    case "remove-feature": {
      if (document.featureNames.length <= 1 || !document.featureNames.includes(edit.name)) return document;
      const featureNames = document.featureNames.filter((name) => name !== edit.name);
      return { ...document, featureNames,
        activeFeatureName: document.activeFeatureName === edit.name ? featureNames[0] : document.activeFeatureName,
        configuration: { ...document.configuration, featureConfigurations: Object.fromEntries(Object.entries(document.configuration.featureConfigurations).filter(([name]) => name !== edit.name)) },
        selection: { ...document.selection, excluded: document.selection.excluded.filter((item) => item.owner !== edit.name), examples: document.selection.examples.filter((item) => item.owner !== edit.name) },
      };
    }
    case "rename-feature": {
      const name = edit.name.trim();
      if (name === edit.oldName || !document.featureNames.includes(edit.oldName)) return document;
      if (document.featureNames.includes(name)) return { ...document, selectionNotice: `Feature name "${name}" is already in use. Choose a unique name.` };
      // Keep invalid draft names visible; projection reports the error and export stays disabled.
      const configurations = document.configuration.featureConfigurations;
      const featureConfigurations = {
        ...Object.fromEntries(Object.entries(configurations).filter(([owner]) => owner !== edit.oldName)),
        ...(Object.hasOwn(configurations, edit.oldName) ? { [name]: configurations[edit.oldName] } : {}),
      };
      return { ...document, featureNames: document.featureNames.map((item) => item === edit.oldName ? name : item),
        activeFeatureName: document.activeFeatureName === edit.oldName ? name : document.activeFeatureName,
        selectionNotice: null,
        configuration: { ...document.configuration, featureConfigurations },
        selection: { ...document.selection, excluded: document.selection.excluded.map((item) => item.owner === edit.oldName ? { ...item, owner: name } : item), examples: document.selection.examples.map((item) => item.owner === edit.oldName ? { ...item, owner: name } : item) },
      };
    }
    case "decision": return configure(document, setSeedDecision(document.configuration, document.activeFeatureName, edit.id, edit.value, document.featureNames));
    case "extension": return configure(document, setSeedExtension(document.configuration, edit.id, edit.enabled, edit.owner));
    case "preset": {
      const current = document.configuration.featureConfigurations[document.activeFeatureName] ?? { presets: {}, decisions: {} };
      const presets = { ...current.presets };
      const decisions = { ...current.decisions };
      if (edit.preset === null) delete presets[edit.module];
      else presets[edit.module] = { preset: edit.preset, version: edit.version };
      for (const option of Object.values(catalog.presets[edit.module]?.options ?? {})) for (const id of Object.keys(option.decisions)) delete decisions[id];
      return configure(document, { ...document.configuration,
        featureConfigurations: { ...document.configuration.featureConfigurations, [document.activeFeatureName]: { ...current, presets, decisions } } });
    }
    case "exclude": {
      const excluded = document.selection.excluded.filter((item) => item.nodeId !== edit.nodeId || item.owner !== edit.owner);
      if (edit.excluded) excluded.push({ nodeId: edit.nodeId, owner: edit.owner });
      return { ...document, selection: { ...document.selection, excluded } };
    }
    case "example": {
      const examples = document.selection.examples.filter((item) => item.id !== edit.id || item.owner !== edit.owner);
      if (edit.included) examples.push({ id: edit.id, owner: edit.owner });
      return { ...document, selectionNotice: null, selection: { ...document.selection, examples } };
    }
    case "starters":
      return edit.included === document.selection.starters
        ? document
        : { ...document, selection: { ...document.selection, starters: edit.included } };
    case "root": return { ...document, paths: { ...document.paths, [edit.root]: edit.enabled ? edit.root : null } };
    case "application-identity": {
      const [[currentId, application]] = Object.entries(document.applications);
      if (currentId === undefined || currentId === edit.id) return document;
      const applications = { ...document.applications };
      delete applications[currentId];
      return { ...document, applications: { ...applications, [edit.id]: application } };
    }
    case "application-root": {
      const [[id, application]] = Object.entries(document.applications);
      if (id === undefined) return document;
      return { ...document, applications: { ...document.applications, [id]: { ...application, root: edit.root } } };
    }
    case "client-testing": {
      const [[id, application]] = Object.entries(document.applications);
      if (id === undefined) return document;
      const testing = { ...application.testing, [edit.key]: edit.value };
      return { ...document, applications: { ...document.applications, [id]: { ...application, testing } } };
    }
    case "client-testing-enabled": {
      const [[id, application]] = Object.entries(document.applications);
      if (id === undefined || (edit.enabled ? application.testing != null : application.testing === null)) return document;
      const testing = edit.enabled ? { ...clientTestingCatalog.defaults } : null;
      return { ...document, applications: { ...document.applications, [id]: { ...application, testing } } };
    }
  }
}
