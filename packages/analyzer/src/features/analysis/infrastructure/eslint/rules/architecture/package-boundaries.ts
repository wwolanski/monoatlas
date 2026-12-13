import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { sharedRulePass } from "#src/features/analysis/infrastructure/eslint/rules/architecture/shared-rule-pass.js";
import { type Context, type Listeners, type Node, type Rule, ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import {
  packageExportAllows, packageForFile, packageForSpecifier,
  packageLayerForFile,
} from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { resolveEslintModule, staticModuleSpecifier } from "#src/features/repository/typescript.js";
import { architectureMessages } from "#src/features/rules/index.js";

type PackageRecord = NonNullable<ReturnType<typeof packageForFile>>;
interface Dependency {
  node: Node;
  specifier: string;
  sourcePackage: PackageRecord | null;
  targetPackage: PackageRecord;
  target: string | null;
  filename: string;
}

function inspect(context: Context, check: (dependency: Dependency) => void): Listeners {
  const configuredSettings = ruleSettings(context);
  if (!configuredSettings?.paths?.packages || configuredSettings.packagePolicy?.enabled === false) return {};
  const settings = configuredSettings.resolverContext ? configuredSettings : {
    ...configuredSettings,
    resolverContext: createResolverContext(),
  };
  const cwd = context.cwd ?? process.cwd();
  const filename = context.physicalFilename ?? context.filename;
  const sourcePackage = packageForFile(filename, settings, cwd);
  if (sourcePackage && !sourcePackage.policy.enabled) return {};

  const visit = (node: Node) => {
    const specifier = staticModuleSpecifier(node);
    if (specifier === null) return;
    const target = resolveEslintModule(context, specifier, settings);
    const targetPackage = packageForSpecifier(specifier, settings, cwd) ?? (
      target ? packageForFile(target, settings, cwd) : null
    );
    if (!targetPackage?.policy.enabled) return;
    check({ node, specifier, sourcePackage, targetPackage, target, filename });
  };

  return moduleDependencyVisitors(visit, context);
}

export const noPrivatePackageImports: Rule = {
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

export const allowedPackageDependencies: Rule = {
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

const layerRules: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  domain: {
    application: "BOUNDARY-001", infrastructure: "BOUNDARY-002", ui: "BOUNDARY-003", composition: "BOUNDARY-013",
  },
  application: { infrastructure: "BOUNDARY-004", ui: "BOUNDARY-005", composition: "BOUNDARY-013" },
  ui: { infrastructure: "BOUNDARY-006", composition: "BOUNDARY-013" },
  infrastructure: { ui: "BOUNDARY-009", composition: "BOUNDARY-013" },
};

const packageLayerRuleIds = [...new Set(Object.values(layerRules).flatMap((rules) => Object.values(rules)))].sort();

function createLayerListeners(context: Context, dispatch: (id: string, node: Node) => void) {
  return inspect(context, ({ node, sourcePackage, targetPackage, target, filename }) => {
    if (!sourcePackage || sourcePackage.root !== targetPackage.root || !target) return;
    const fromLayer = packageLayerForFile(filename, sourcePackage);
    const toLayer = packageLayerForFile(target, targetPackage);
    const ruleId = fromLayer && toLayer ? layerRules[fromLayer]?.[toLayer] : null;
    if (ruleId) dispatch(ruleId, node);
  });
}

function packageLayerRule(ruleId: string): Rule {
  const definition = Object.values(architectureMessages).find(({ code }) => code === ruleId);
  if (!definition) throw new Error(`Missing architecture message for ${ruleId}`);
  return {
    meta: {
      type: "problem",
      schema: [],
      messages: { [ruleId]: definition.message },
    },
    create(context) {
      return sharedRulePass(context, "package-layer-boundaries", (dispatch) => createLayerListeners(context, dispatch),
        (id: string, node: Node) => {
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
