import { architectureDecisionCatalog as catalog, resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

const API_VERSION = "monoatlas.architecture-options/v1";

function unique(values) { return [...new Set(values)]; }

function replaceChoice(architecture, featureName, collection, id, value, scope) {
  const next = structuredClone(architecture);
  if (scope === "repository" || featureName === undefined) next[collection] = { ...(next[collection] ?? {}), [id]: value };
  else {
    next.features ??= {};
    next.features[featureName] ??= {};
    next.features[featureName][collection] = { ...(next.features[featureName][collection] ?? {}), [id]: value };
  }
  return next;
}

function referencePaths(reference) {
  const pathFor = (role) => reference.nodes.find((node) => node.role === role)?.path ?? null;
  return { source: pathFor("source") ?? "src", features: pathFor("features") ?? "src/features",
    packages: pathFor("packages"), tests: pathFor("tests") };
}

function compositionIssue(reference, candidate, featureName) {
  try {
    const paths = referencePaths(reference);
    let templateName = "monoatlasOptionsTemplate";
    while (Object.hasOwn(candidate.features ?? {}, templateName)) templateName += "1";
    const names = featureName === undefined ? [templateName, ...Object.keys(candidate.features ?? {})] : [featureName];
    resolveArchitectureSelections(candidate, featureName);
    for (const name of names) {
      resolveArchitectureSelections(candidate, name === templateName && featureName === undefined ? undefined : name);
      createReferenceArchitecture({ architecture: candidate, paths, featureName: name });
    }
    return null;
  } catch (error) { return error.message; }
}

function composeReasons(reference, candidate, featureName, required, activeExtensions, restriction) {
  const reasons = [];
  const missing = required.filter((id) => !activeExtensions[id]);
  if (missing.length) reasons.push({ code: "extension-required", message: `Enable required extension${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.` });
  if (restriction) reasons.push(restriction);
  const issue = !missing.length && !restriction ? compositionIssue(reference, candidate, featureName) : null;
  if (issue) {
    reasons.push({ code: "invalid-composition", message: issue });
  }
  return reasons;
}

/** Return catalog choices relevant to a resolved architecture node.
 * @param {object} reference
 * @param {object} node
 * @param {{ featureName?: string }} [options]
 */
export function getArchitectureOptions(reference, node, { featureName } = {}) {
  const scope = featureName === undefined ? "repository" : "feature";
  const owner = scope === "repository" ? "repository" : featureName;
  if (!node) return { apiVersion: API_VERSION, scope, owner, decisions: [], extensions: [], presets: [] };

  const architecture = reference.architecture;
  const { decisionRecord, extensionRecord, presetRecord } = resolveArchitectureSelections(architecture, featureName);
  const decisionsById = new Map(decisionRecord.map((entry) => [entry.id, entry]));
  const extensionsById = new Map(extensionRecord.map((entry) => [entry.id, entry]));
  const activeExtensions = Object.fromEntries(extensionRecord.map(({ id, enabled }) => [id, enabled]));
  const featureNode = node.role === "feature";
  const nodeModule = node.module ?? node.role;
  const repositoryAppRoot = node.owner === "repository" && node.nodeId === "repository.app";
  const decisions = Object.entries(catalog.decisions).filter(([id, definition]) =>
    featureNode || repositoryAppRoot && definition.scope === "repository" && definition.module === "global-state" ||
      definition.module === nodeModule || definition.affects?.includes(nodeModule) || decisionsById.get(id)?.affectedModules.includes(nodeModule) ||
      Object.values(definition.options).some((option) => option.affects?.includes(nodeModule)))
    .map(([id, definition]) => {
      const current = decisionsById.get(id);
      const localScope = definition.scope === "repository" ? "repository" : "feature";
      const blueprint = catalog.blueprints[architecture.blueprint];
      const restriction = definition.scope === "repository" && featureName !== undefined
        ? { code: "repository-scope", message: "This choice applies to the repository and cannot be changed for one feature." }
        : definition.scope === "feature" && featureName !== undefined && !blueprint.featureOverrides.includes(id)
          ? { code: "override-not-allowed", message: "The selected blueprint does not allow this feature to override the choice." }
          : null;
      const options = Object.entries(definition.options).map(([value, option]) => {
        const requires = unique([...extensionRequirements(definition), ...extensionRequirements(option)]);
        const candidate = replaceChoice(architecture, featureName, "decisions", id, value, localScope);
        const reasons = composeReasons(reference, candidate, featureName, requires, activeExtensions, restriction);
        return { value, label: option.label, description: option.description, available: reasons.length === 0,
          requires, affects: option.affects ?? definition.affects ?? [definition.module], reasons };
      });
      return { id, label: definition.label, description: definition.description, module: definition.module,
        scope: definition.scope, current, affects: definition.affects ?? [definition.module], options };
    });

  const extensions = Object.entries(catalog.extensions).filter(([, definition]) =>
    featureNode || repositoryAppRoot && definition.scope === "repository" && definition.module === "global-state" || definition.module === nodeModule)
    .map(([id, definition]) => {
      const current = extensionsById.get(id);
      const overrideAllowed = featureName === undefined || definition.scope !== "feature" || catalog.blueprints[architecture.blueprint].extensionOverrides.includes(id);
      const options = [false, true].map((value) => {
        const requires = value ? extensionRequirements(definition) : [];
        const candidate = replaceChoice(architecture, featureName, "extensions", id, value, definition.scope);
        const reasons = [];
        if (definition.scope === "repository" && featureName !== undefined) {
          reasons.push({ code: "repository-scope", message: "This capability applies to the repository. Configure it from the application scope; it cannot be changed for one feature." });
        }
        if (value && requires.some((requiredId) => !activeExtensions[requiredId])) {
          const missing = requires.filter((requiredId) => !activeExtensions[requiredId]);
          reasons.push({ code: "extension-required", message: `Enable required extension${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.` });
        }
        if (!overrideAllowed) reasons.push({ code: "override-not-allowed", message: "The selected blueprint does not allow this feature to override the choice." });
        const issue = !reasons.length ? compositionIssue(reference, candidate, featureName) : null;
        if (issue) {
          reasons.push({ code: "invalid-composition", message: issue });
          if (!value && current?.enabled && catalog.modules[definition.module]?.state &&
              (definition.scope === "repository" || featureName !== undefined)) {
            const request = definition.scope === "repository"
              ? { kind: "configure-state", scope: { kind: "repository" }, extensions: { [id]: false } }
              : { kind: "configure-state", feature: featureName, extensions: { [id]: false } };
            reasons.push({
              code: "supported-transition",
              message: `To plan disabling this state extension and retire its scoped choices, save ${JSON.stringify(request)} as disable-state.json and run matlas plan disable-state.json. The plan preserves existing source for manual migration.`,
            });
          }
        }
        return { value, available: reasons.length === 0, requires, reasons };
      });
      return { id, label: definition.label, description: definition.description, module: definition.module, current, options };
    });
  const presets = Object.entries(catalog.presets).filter(([module]) => featureNode || module === nodeModule)
    .map(([module, definition]) => {
      const requires = extensionRequirements(definition);
      const restriction = featureName === undefined
        ? { code: "feature-required", message: "Select a feature instance to choose a local module preset." } : null;
      const options = Object.entries(definition.options).map(([value, option]) => {
        const candidate = replaceChoice(architecture, featureName, "presets", module, { preset: value, version: definition.version }, "feature");
        const reasons = composeReasons(reference, candidate, featureName, requires, activeExtensions, restriction);
        return { value, label: option.label, description: option.description, version: definition.version,
          decisions: { ...option.decisions }, requires: [...requires], affects: [module], available: reasons.length === 0, reasons };
      });
      return { module, label: definition.label, scope: definition.scope, current: presetRecord.find((entry) => entry.module === module) ?? null, options };
    });
  return { apiVersion: API_VERSION, scope, owner, decisions, extensions, presets };
}
