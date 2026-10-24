import {
  packageExportAllows,
  packageForFile,
  packageForSpecifier,
  packageLayerForFile,
} from "#src/infrastructure/repository/package-context.js";
import {
  staticModuleSpecifier,
} from "#src/infrastructure/repository/module-specifier-resolver.js";
import { architectureMessages } from "#src/domain/rules/registry/index.js";
import { moduleDependencyVisitors } from "#src/infrastructure/repository/module-dependency-visitors.js";
import { resolveEslintModule } from "#src/infrastructure/repository/eslint-module-resolver.js";

function inspect(context, check) {
  const settings = context.settings?.repoatlas ?? {};
  if (!settings.paths?.packages || settings.packagePolicy?.enabled === false) return {};
  const cwd = context.cwd ?? process.cwd();
  const filename = context.physicalFilename ?? context.filename;
  const sourcePackage = packageForFile(filename, settings, cwd);
  if (sourcePackage && !sourcePackage.policy.enabled) return {};

  const visit = (node) => {
    const specifier = staticModuleSpecifier(node);
    if (specifier === null) return;
    const target = resolveEslintModule(context, specifier);
    const targetPackage = packageForSpecifier(specifier, settings, cwd) ?? (
      target ? packageForFile(target, settings, cwd) : null
    );
    const resolvedPackage = targetPackage;
    if (!resolvedPackage || !resolvedPackage.policy.enabled) return;
    check({ node, specifier, sourcePackage, targetPackage: resolvedPackage, target, settings, cwd, filename });
  };

  return moduleDependencyVisitors(visit, context);
}

const FORBIDDEN_LAYERS = Object.freeze({
  domain: new Set(["application", "infrastructure", "ui", "composition"]),
  application: new Set(["infrastructure", "ui", "composition"]),
  infrastructure: new Set(["ui", "composition"]),
  ui: new Set(["infrastructure", "composition"]),
});

export const noPrivatePackageImports = {
  meta: {
    type: "problem",
    schema: [],
    messages: { privatePackageImport: architectureMessages.privatePackageImport.message },
  },
  create(context) {
    return inspect(context, ({ node, specifier, sourcePackage, targetPackage, target }) => {
      if (targetPackage.policy.enforcePublicImports === false) return;
      if (sourcePackage?.root === targetPackage.root) return;
      const validPublicSpecifier = !target && packageExportAllows(targetPackage, specifier);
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

export const packageLayerBoundaries = {
  meta: {
    type: "problem",
    schema: [],
    messages: { packageLayerDependency: architectureMessages.packageLayerDependency.message },
  },
  create(context) {
    return inspect(context, ({ node, sourcePackage, targetPackage, target, filename }) => {
      if (!sourcePackage || sourcePackage.root !== targetPackage.root || !target) return;
      const fromLayer = packageLayerForFile(filename, sourcePackage);
      const toLayer = packageLayerForFile(target, targetPackage);
      if (!fromLayer || !toLayer || !FORBIDDEN_LAYERS[fromLayer]?.has(toLayer)) return;
      context.report({
        node,
        messageId: "packageLayerDependency",
        data: { packageName: sourcePackage.name, fromLayer, toLayer },
      });
    });
  },
};
