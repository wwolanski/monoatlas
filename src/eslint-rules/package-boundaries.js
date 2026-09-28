import {
  packageExportAllows,
  packageForFile,
  packageForSpecifier,
  packageLayerForFile,
} from "#src/eslint-rules/package-context.js";
import {
  resolveModuleSpecifier,
  staticModuleSpecifier,
} from "#src/eslint-rules/module-specifier-resolver.js";
import { architectureMessages } from "#src/registry/index.js";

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
    const targetPackage = packageForSpecifier(specifier, settings, cwd);
    const resolution = targetPackage
      ? null
      : resolveModuleSpecifier({ importerPath: filename, specifier, settings, cwd });
    const resolvedPackage = targetPackage ?? (
      resolution?.target ? packageForFile(resolution.target, settings, cwd) : null
    );
    if (!resolvedPackage || !resolvedPackage.policy.enabled) return;
    check({ node, specifier, sourcePackage, targetPackage: resolvedPackage, target: resolution?.target, settings, cwd, filename });
  };

  return {
    ImportDeclaration: (node) => visit(node.source),
    ExportAllDeclaration: (node) => visit(node.source),
    ExportNamedDeclaration: (node) => {
      if (node.source) visit(node.source);
    },
    ImportExpression: (node) => {
      if (node.source.type === "Literal") visit(node.source);
    },
    CallExpression: (node) => {
      if (node.callee.type === "Identifier" && node.callee.name === "require" && node.arguments.length === 1) {
        visit(node.arguments[0]);
      }
    },
    TSExternalModuleReference: (node) => visit(node.expression),
    TSImportType: (node) => visit(node.source ?? node.argument),
  };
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
