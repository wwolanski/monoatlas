import path from "node:path";
import { featureForFile, staticModuleSpecifier } from "#src/infrastructure/repository/module-specifier-resolver.js";
import { moduleDependencyVisitors } from "#src/infrastructure/repository/module-dependency-visitors.js";
import { classifyTestFile } from "#src/infrastructure/repository/test-policy.js";
import { resolveLibraryIntegrationNode } from "#src/infrastructure/eslint/library-integration-settings.js";

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function allowedFor(definition, feature, node, integrationSettings) {
  if (!node) return false;
  if (feature) {
    return definition.featureRoles.includes(node.role) &&
      (!definition.featureModuleRoles?.[node.role] || definition.featureModuleRoles[node.role].includes(node.module));
  }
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

export default {
  meta: {
    type: "problem",
    docs: { description: "Enforce explicitly selected library integrations and their resolved architectural roles." },
    schema: [],
    messages: {
      featureNotSelected: 'Feature "{{featureName}}" imports "{{packageName}}", but its "{{decision}}" decision is "{{value}}". Select "{{decision}}: {{option}}" when this feature owns this integration; otherwise remove the library dependency from this feature.',
      applicationNotSelected: 'Repository code imports "{{packageName}}", but no active architectural scope selects "{{decision}}: {{option}}". Declare the integration in its owning scope before wiring repository providers.',
      featureRole: 'Feature "{{featureName}}" imports "{{packageName}}" from "{{file}}", whose resolved role is "{{role}}". Place the integration implementation in its permitted responsibilities: {{allowed}}. Pass library-independent values and operations to other roles through their contracts.',
      applicationRole: 'Repository code imports "{{packageName}}" from "{{file}}", whose resolved role is "{{role}}". Place the integration wiring in its declared repository responsibilities: {{allowed}}.',
      unresolvedRole: 'Library package "{{packageName}}" is imported from "{{file}}", outside a declared architecture role. Place this implementation in its integration responsibilities: {{allowed}}.',
    },
  },
  create(context) {
    const settings = context.settings?.repoatlas ?? {};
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
    const check = (source) => {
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
      // A shared package can serve several selected integrations. Its import
      // must satisfy at least one active owner's declared responsibilities.
      if (activeMatches.some(({ definition, node, state }) => allowedFor(definition, feature, node, state))) return;
      const { integration, definition, state, featureState, node } = activeMatches[0] ?? matches[0];
      const data = {
        featureName: feature?.name ?? "", packageName: specifier, file: relative, role: node?.role ?? "unrecognized",
        decision: integration.decision, value: featureState?.value ?? "none", option: integration.value,
        allowed: (activeMatches.length ? activeMatches : [{ definition, state }])
          .map((entry) => allowedLocations(entry.definition, entry.state)).join("; "),
      };
      const messageId = !activeMatches.length ? feature ? "featureNotSelected" : "applicationNotSelected"
        : !node ? "unresolvedRole" : feature ? "featureRole" : "applicationRole";
      context.report({ node: source, messageId, data });
    };
    return moduleDependencyVisitors(check, context);
  },
};
