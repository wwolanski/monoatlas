import type { ArchitectureElement } from "#src/features/architecture/domain/architecture-elements.types.js";
import { resolvePackageRoles } from "#src/features/architecture/domain/package-contract.js";
import { packageFeaturePolicy } from "#src/features/architecture/domain/package-layers.js";
import { packagePortReferences } from "#src/features/architecture/domain/package-ports.js";
import { portableScopes } from "#src/features/architecture/domain/portable-architecture.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import type { RepositoryModel, RepositoryOwner, RepositoryScope } from "#src/features/architecture/domain/repository-model.types.js";
import { serverPortBoundaryContexts } from "#src/features/architecture/domain/server-architecture.js";

export const sourceLintElements = {
  "react/no-array-index-key": "browserModule",
  "react/button-has-type": "browserModule",
  "react/jsx-no-constructed-context-values": "browserModule",
  "react/no-object-type-as-default-prop": "browserModule",
  "eslint/complexity": "sourceFile",
  "eslint/max-lines-per-function": "sourceFile",
  "eslint/max-depth": "sourceFile",
  "import/max-dependencies": "sourceFile",
  "import/no-unassigned-import": "moduleLayer",
  "typescript/no-unsafe-type-assertion": "typedExpression",
  "typescript/return-await": "typedExpression",
  "typescript/use-unknown-in-catch-callback-variable": "typedExpression",
  "import/no-mutable-exports": "moduleSource",
  "eslint/preserve-caught-error": "sourceFile",
  "oxc/missing-throw": "sourceFile",
  "eslint/array-callback-return": "sourceFile",
  "unicorn/no-invalid-fetch-options": "sourceFile",
  "unicorn/no-invalid-remove-event-listener": "sourceFile",
  "unicorn/no-array-fill-with-reference-type": "sourceFile",
  "typescript/no-import-type-side-effects": "typeScriptSource",
} as const satisfies Record<string, ArchitectureElement>;

export function isSourceLintExecutor(executor: { provider?: string; integration: string; rule?: string }): boolean {
  return executor.provider === "oxlint" && executor.integration === "native" && !!executor.rule && Object.hasOwn(sourceLintElements, executor.rule);
}

interface SourceOwner {
  scoped: Readonly<Record<string, readonly string[]>>;
  owner: RepositoryOwner;
  scope: RepositoryScope;
  workspaceId: string;
  paths: readonly string[];
  excludedPaths: readonly string[];
  rules: Readonly<Record<string, unknown>>;
}

function adapterRoots(nodes: readonly { nodeId: string; path: string }[]): string[] {
  const sides = nodes.filter(node => ["feature.adapters-in-dir", "feature.adapters-out-dir"].includes(node.nodeId));
  return (sides.length ? sides : nodes.filter(node => node.nodeId === "feature.adapters-dir")).map(node => node.path);
}

function applicationAdapters(app: RepositoryModel["applications"][number]): string[] {
  const { architecture, paths } = app;
  if (!architecture) return [];
  if (architecture.profile === "module-layered") {
    return serverPortBoundaryContexts({ ...app, architecture }).flatMap(context => adapterRoots(context.boundaries));
  }
  return app.units.flatMap(unit => {
    const reference = createReferenceArchitecture({ architecture, featureName: unit.id,
      paths: { source: paths.source, features: paths.units, tests: paths.tests, packages: null } });
    return adapterRoots(reference.nodes);
  });
}

function packageInnerLayers(pkg: RepositoryModel["packages"][number], directories?: readonly string[]): string[] {
  const roles = pkg.observedRoles ?? resolvePackageRoles(pkg, directories);
  const layers = pkg.policy.features && pkg.policy.enabled
    ? Object.keys(pkg.policy.features).map(name => packageFeaturePolicy(pkg.policy, name).layers) : [roles];
  return layers.flatMap(entry => [entry.domain, entry.application].filter(Boolean)
    .map(path => pkg.root === "." ? path : pkg.root + "/" + path));
}

function reactRules(roots: string[]) {
  return { "REACT-039": roots, "REACT-040": roots, "REACT-041": roots, "REACT-042": roots };
}

export function sourceLintOwners(model: RepositoryModel, directories?: readonly string[]): SourceOwner[] {
  const owners: SourceOwner[] = [];
  for (const app of model.applications) {
    if (app.support === "contract-only") continue;
    const inner = app.units.flatMap(unit => [app.roles.domain, app.roles.application].filter(Boolean)
      .map(directory => unit.path + "/" + directory));
    const scoped = { ...reactRules(app.profile.id === "react-client" ? [app.paths.source] : []),
      "BOUNDARY-076": inner, "TYPESCRIPT-011": applicationAdapters(app) };
    owners.push({ scoped, owner: app.owner, scope: { kind: "application", applicationId: app.id }, workspaceId: app.workspaceId,
      paths: [app.paths.source], excludedPaths: [app.paths.tests], rules: app.rules });
  }
  for (const pkg of model.packages) {
    if (!(pkg.policy.sourceLint ?? pkg.policy.enabled)) continue;
    const roots = portableScopes({ pkg }).filter(entry => entry.portable?.extensions.react).map(entry => entry.root);
    const scoped = { ...reactRules(roots), "BOUNDARY-076": packageInnerLayers(pkg, directories),
      "TYPESCRIPT-011": packagePortReferences(pkg).flatMap(reference => adapterRoots(reference.nodes)) };
    owners.push({ scoped, owner: pkg.owner, scope: { kind: "package", packageId: pkg.id }, workspaceId: pkg.workspaceId,
      paths: [pkg.root], excludedPaths: [], rules: {} });
  }
  return owners;
}

export function matchesSourceLintFile(ruleId: string, file: string): boolean {
  if (/\.d\.[cm]?ts$/i.test(file)) return false;
  if (ruleId.startsWith("REACT-")) return /\.(?:[jt]sx|m?js)$/i.test(file);
  return ruleId === "IMPORT-003" || ruleId.startsWith("TYPESCRIPT-") ? /\.(?:[cm]?ts|tsx)$/i.test(file) : /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file);
}
