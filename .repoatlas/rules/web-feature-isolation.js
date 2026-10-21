import path from "node:path";

const MESSAGE_ID = "crossFeatureDependency";

function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function literalSpecifier(node) {
  return node?.type === "Literal" && typeof node.value === "string"
    ? node.value
    : null;
}

function targetForSpecifier(specifier, importer, settings) {
  const { root, alias, paths = {} } = settings;
  const sourcePath = paths.source ?? "apps/web/src";
  let target;

  if (specifier.startsWith(".")) {
    target = path.resolve(path.dirname(importer), specifier);
  } else if (typeof alias === "string" && specifier.startsWith(`${alias}/`)) {
    target = path.resolve(root, sourcePath, specifier.slice(alias.length + 1));
  } else {
    return null;
  }

  const featuresRoot = path.resolve(root, paths.features ?? path.join(sourcePath, "features"));
  if (!isWithin(featuresRoot, target)) return null;
  return { target, featuresRoot };
}

function create(context) {
  const settings = context.settings?.repoatlas ?? {};
  const root = settings.root ?? context.cwd ?? process.cwd();
  const featuresRoot = path.resolve(root, settings.paths?.features ?? "apps/web/src/features");
  const importer = path.resolve(context.physicalFilename ?? context.filename);
  if (!isWithin(featuresRoot, importer)) return {};

  const sourceFeature = path.relative(featuresRoot, importer).split(path.sep)[0];
  if (!sourceFeature || sourceFeature === ".") return {};

  const check = (sourceNode, reportNode = sourceNode) => {
    const specifier = literalSpecifier(sourceNode);
    if (specifier === null) return;

    const resolved = targetForSpecifier(specifier, importer, { ...settings, root });
    if (!resolved) return;
    const targetFeature = path.relative(resolved.featuresRoot, resolved.target).split(path.sep)[0];
    if (!targetFeature || targetFeature === sourceFeature) return;

    context.report({
      node: reportNode,
      messageId: MESSAGE_ID,
      data: { source: sourceFeature, target: targetFeature },
    });
  };

  return {
    ImportDeclaration(node) {
      check(node.source, node);
    },
    ExportNamedDeclaration(node) {
      if (node.source) check(node.source, node);
    },
    ExportAllDeclaration(node) {
      check(node.source, node);
    },
    ImportExpression(node) {
      check(node.source, node);
    },
    CallExpression(node) {
      if (node.callee.type === "Identifier" && node.callee.name === "require") {
        check(node.arguments[0], node);
      }
    },
  };
}

export default {
  meta: {
    type: "problem",
    docs: { description: "Prevent direct dependencies between web features." },
    schema: [],
    messages: {
      [MESSAGE_ID]:
        'WEB-001: feature "{{source}}" depends on feature "{{target}}" directly. Compose features in apps/web/src/app/routes and pass data or render slots inward; put only feature-independent contracts in shared/ and keep feature-specific behavior in its owning feature.',
    },
  },
  create,
};
