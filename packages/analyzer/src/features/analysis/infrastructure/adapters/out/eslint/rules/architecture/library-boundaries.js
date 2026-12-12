import path from "node:path";

import { sharedRulePass } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/shared-rule-pass.js";
import { resolveLibraryIntegrationNode } from "#src/features/architecture/domain/library-integrations.js";
import { moduleDependencyVisitors } from "#src/features/repository/infrastructure/adapters/out/module-dependency-visitors.js";
import { featureForFile, staticModuleSpecifier } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/adapters/out/test-policy.js";

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function allowedFor(definition, feature, node, integrationSettings) {
  if (!node) return false;
  if (feature) return definition.featureRoles.includes(node.role) &&
    (!definition.featureModuleRoles?.[node.role] || definition.featureModuleRoles[node.role].includes(node.module));
  return definition.repositoryRoles.includes(node.role) && integrationSettings.repositoryNodes.some((boundary) =>
    definition.repositoryNodes.includes(boundary.nodeId) && (node.path === boundary.path || node.path.startsWith(`${boundary.path}/`)));
}

function allowedLocations(definition, state) {
  const feature = definition.featureRoles.map((role) => {
    const modules = definition.featureModuleRoles?.[role];
    return modules ? `feature ${role} in module ${modules.join(" or ")}` : `feature ${role}`;
  });
  const repository = state.repositoryNodes.filter((node) => definition.repositoryNodes.includes(node.nodeId))
    .map((node) => `${node.role} at ${node.path}`);
  return [...feature, ...repository].join("; ");
}

function createListeners(context, dispatch) {
  const settings = context.settings?.monoatlas ?? {};
  if (!settings.libraryIntegrations?.length || !settings.paths?.features) return {};
  const cwd = context.cwd ?? process.cwd();
  const raw = context.physicalFilename ?? context.filename;
  if (typeof raw !== "string" || raw === "<input>" || raw === "<text>") return {};
  const filename = path.resolve(cwd, raw);
  if (classifyTestFile(filename, settings, cwd)) return {};
  const root = path.resolve(settings.root ?? cwd);
  const feature = featureForFile(filename, settings, cwd);
  if (!feature && !inside(path.resolve(root, settings.paths.source ?? "src"), filename) &&
      !(settings.paths.packages && inside(path.resolve(root, settings.paths.packages), filename))) return {};
  const relative = path.relative(root, filename).split(path.sep).join("/");
  return moduleDependencyVisitors((source) => {
    const specifier = staticModuleSpecifier(source);
    if (specifier === null) return;
    const matches = settings.libraryIntegrations.flatMap((state) => {
      const integration = state.integration;
      const definition = integration.packages.find(({ name }) => specifier === name || specifier.startsWith(`${name}/`));
      if (!definition) return [];
      const featureState = feature ? state.features[feature.name] : null;
      const node = resolveLibraryIntegrationNode(feature ? featureState?.nodes ?? [] : state.repositoryNodes, relative);
      const active = feature ? featureState?.active : state.repositoryActive || state.activeFeatures.length > 0;
      return [{ state, integration, definition, featureState, node, active }];
    });
    if (!matches.length) return;
    const activeMatches = matches.filter((entry) => entry.active);
    // Shared packages can serve several selected integrations. A valid active
    // owner is sufficient; otherwise report the precise failed requirement.
    if (activeMatches.some(({ definition, node, state }) => allowedFor(definition, feature, node, state))) return;
    const { integration, featureState, node } = activeMatches[0] ?? matches[0];
    const locations = (activeMatches.length ? activeMatches : matches)
      .map((entry) => allowedLocations(entry.definition, entry.state)).filter(Boolean);
    const data = {
      featureName: feature?.name ?? "", packageName: specifier, file: relative,
      role: node?.role ?? "unrecognized", decision: integration.decision,
      value: featureState?.value ?? "none", option: integration.value,
      allowed: [...new Set(locations)].join("; "),
    };
    dispatch(activeMatches.length ? "BOUNDARY-025" : "BOUNDARY-024", source, data);
  }, context);
}

function rule(ruleId = null) {
  return {
    meta: {
      type: "problem",
      docs: { description: ruleId === "BOUNDARY-024"
        ? "Require the imported library integration to be selected for the actual owner."
        : ruleId === "BOUNDARY-025"
          ? "Require active library integrations to be imported from an allowed architecture role."
          : "Check integration selection and role constraints for recognized library imports." },
      schema: [],
      messages: {
        "BOUNDARY-024": 'Code imports "{{packageName}}", but this integration is not selected for its actual owner. Select "{{decision}}: {{option}}" in that owner or remove the import.',
        "BOUNDARY-025": 'Code imports "{{packageName}}" from "{{file}}" in the "{{role}}" role, which is not allowed for this integration. Move it to {{allowed}} and pass a library-independent capability through the owner contract.',
      },
    },
    create(context) {
      return sharedRulePass(context, "library-integration-imports", (dispatch) => createListeners(context, dispatch),
        (id, node, data) => {
          if (ruleId === null || id === ruleId) context.report({ node, messageId: id, data });
        });
    },
  };
}

export const libraryBoundaryRules = Object.freeze({
  "library-integration-selected": rule("BOUNDARY-024"),
  "library-integration-role": rule("BOUNDARY-025"),
});

export default rule();
