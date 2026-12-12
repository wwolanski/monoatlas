import { sharedRulePass } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/shared-rule-pass.js";
import { resolveEslintModule } from "#src/features/repository/infrastructure/adapters/out/eslint-module-resolver.js";
import { moduleDependencyVisitors } from "#src/features/repository/infrastructure/adapters/out/module-dependency-visitors.js";
import {
  staticModuleSpecifier,
} from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import {
  packageExportAllows,
  packageForFile,
  packageForSpecifier,
  packageLayerForFile,
} from "#src/features/repository/infrastructure/adapters/out/package-context.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";

function inspect(context, check) {
  const configuredSettings = context.settings?.monoatlas;
  if (!configuredSettings?.paths?.packages || configuredSettings.packagePolicy?.enabled === false) return {};
  const settings = configuredSettings.resolverContext ? configuredSettings : {
    ...configuredSettings,
    resolverContext: createResolverContext(),
  };
  const cwd = context.cwd ?? process.cwd();
  const filename = context.physicalFilename ?? context.filename;
  const sourcePackage = packageForFile(filename, settings, cwd);
  if (sourcePackage && !sourcePackage.policy.enabled) return {};

  const visit = (node) => {
    const specifier = staticModuleSpecifier(node);
    if (specifier === null) return;
    const target = resolveEslintModule(context, specifier, settings);
    const targetPackage = packageForSpecifier(specifier, settings, cwd) ?? (
      target ? packageForFile(target, settings, cwd) : null
    );
    const resolvedPackage = targetPackage;
    if (!resolvedPackage || !resolvedPackage.policy.enabled) return;
    check({ node, specifier, sourcePackage, targetPackage: resolvedPackage, target, settings, cwd, filename });
  };

  return moduleDependencyVisitors(visit, context);
}

export const noPrivatePackageImports = {
  meta: {
    type: "problem",
    schema: [],
    messages: { privatePackageImport: architectureMessages.privatePackageImport.message },
  },
  create(context) {
    return inspect(context, ({ node, specifier, sourcePackage, targetPackage }) => {
      if (targetPackage.policy.enforcePublicImports === false) return;
      if (sourcePackage?.root === targetPackage.root) return;
      const isPackageNameSpecifier = specifier === targetPackage.name ||
        specifier.startsWith(`${targetPackage.name}/`);
      const validPublicSpecifier = isPackageNameSpecifier && packageExportAllows(targetPackage, specifier);
      if (validPublicSpecifier) return;
      context.report({
        node,
        messageId: "privatePackageImport",
        data: { packageName: targetPackage.name, specifier },
      });
    });
  },
};

export const allowedPackageDependencies = {
  meta: {
    type: "problem",
    schema: [],
    messages: { forbiddenPackageDependency: architectureMessages.forbiddenPackageDependency.message },
  },
  create(context) {
    return inspect(context, ({ node, sourcePackage, targetPackage }) => {
      if (!sourcePackage || sourcePackage.root === targetPackage.root) return;
      const allowed = sourcePackage.policy.allowedDependencies;
      if (allowed === null || allowed.includes(targetPackage.name)) return;
      context.report({
        node,
        messageId: "forbiddenPackageDependency",
        data: { sourcePackage: sourcePackage.name, targetPackage: targetPackage.name },
      });
    });
  },
};

const packageLayerRuleIds = Object.freeze([
  "BOUNDARY-001", "BOUNDARY-002", "BOUNDARY-003", "BOUNDARY-004",
  "BOUNDARY-005", "BOUNDARY-006", "BOUNDARY-009", "BOUNDARY-013",
]);
const messageFor = (ruleId) => Object.values(architectureMessages).find((definition) => definition.code === ruleId)?.message;

const layerRule = (from, to) => {
  if (from === "domain") return { application: "BOUNDARY-001", infrastructure: "BOUNDARY-002", ui: "BOUNDARY-003" }[to];
  if (from === "application") return { infrastructure: "BOUNDARY-004", ui: "BOUNDARY-005" }[to];
  if (from === "ui" && to === "infrastructure") return "BOUNDARY-006";
  if (from === "infrastructure" && to === "ui") return "BOUNDARY-009";
  if (to === "composition" && ["domain", "application", "infrastructure", "ui"].includes(from)) return "BOUNDARY-013";
  return null;
};

function createLayerListeners(context, dispatch) {
  return inspect(context, ({ node, sourcePackage, targetPackage, target, filename }) => {
    if (!sourcePackage || sourcePackage.root !== targetPackage.root || !target) return;
    const fromLayer = packageLayerForFile(filename, sourcePackage);
    const toLayer = packageLayerForFile(target, targetPackage);
    const ruleId = fromLayer && toLayer ? layerRule(fromLayer, toLayer) : null;
    if (ruleId) dispatch(ruleId, node);
  });
}

function packageLayerRule(ruleId) {
  return {
    meta: {
      type: "problem",
      schema: [],
      messages: { [ruleId]: messageFor(ruleId) },
    },
    create(context) {
      return sharedRulePass(context, "package-layer-boundaries", (dispatch) => createLayerListeners(context, dispatch),
        (id, node) => {
          if (id === ruleId) context.report({ node, messageId: ruleId });
        });
    },
  };
}

export const packageLayerBoundaryRules = Object.freeze(Object.fromEntries(
  packageLayerRuleIds.map((id) => [
    id.toLowerCase(), packageLayerRule(id),
  ]),
));
