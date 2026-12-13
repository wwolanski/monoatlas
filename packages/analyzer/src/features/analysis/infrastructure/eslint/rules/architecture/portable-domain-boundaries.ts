import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Context, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  evaluatePortableDomainBoundary, libraryIntegrationCatalog, resolvePortableIntegrations, type PortableDomainBoundary,
  type PortableScope,
} from "#src/features/architecture/index.js";
import { createImportOrigins, staticModuleSpecifier } from "#src/features/repository/typescript.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

type PortableModule = "client-state" | "ui-state" | "workflow-state";

function under(file: string, root: string) {
  return file === root || file.startsWith(root + path.sep);
}

function packageNames(scope: PortableScope, modules: readonly PortableModule[]) {
  const resolvedModules = new Set(resolvePortableIntegrations(scope).map(({ module }) => module));
  const activeModules = modules.filter((module) => resolvedModules.has(module) || scope.portable?.extensions[module]);
  return [...new Set(Object.values(libraryIntegrationCatalog.integrations)
    .filter(({ module }) => activeModules.includes(module as PortableModule))
    .flatMap(({ packages }) => packages.map(({ name }) => name)))];
}

function importedNames(source: Node, declaration: Node) {
  const parent = source.parent;
  if (parent && "specifiers" in parent && Array.isArray(parent.specifiers) && parent.specifiers.length) {
    return parent.specifiers.map((item) => item.type === AST_NODE_TYPES.ImportDefaultSpecifier ? "default"
      : item.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? "*"
        : "imported" in item ? item.imported.type === AST_NODE_TYPES.Identifier ? item.imported.name : item.imported.value
          : item.local.type === AST_NODE_TYPES.Identifier ? item.local.name : "*");
  }
  if ("exported" in declaration) return ["*"];
  return ["*"];
}

function importKind(source: Node, declaration: Node) {
  if (declaration.type === AST_NODE_TYPES.TSImportType || "importKind" in declaration && declaration.importKind === "type" ||
      "exportKind" in declaration && declaration.exportKind === "type") return "type";
  const parent = source.parent;
  if (parent && "importKind" in parent && parent.importKind === "type" || parent && "exportKind" in parent && parent.exportKind === "type") return "type";
  const specifiers = parent && "specifiers" in parent && Array.isArray(parent.specifiers) ? parent.specifiers : [];
  return specifiers.length > 0 && specifiers.every((specifier) =>
    "importKind" in specifier && specifier.importKind === "type" || "exportKind" in specifier && specifier.exportKind === "type") ? "type" : "value";
}

function rule(ruleId: PortableDomainBoundary, modules: readonly PortableModule[]): Rule {
  const definition = Object.values(lintMessageRegistry.architecture).find((entry) => entry.code === ruleId)!;
  const localRule = ruleId === "BOUNDARY-014" ? "local/portable-domain-state-boundary" : "local/portable-domain-store-boundary";
  const executor = definition.executors.find(({ rule }) => rule === localRule);
  return {
    meta: {
      type: "problem", schema: [], docs: { description: definition.summary },
      messages: { violation: definition.message },
    },
    create(context: Context) {
      const settings = ruleSettings(context);
      const cwd = context.cwd ?? process.cwd();
      const filename = context.physicalFilename ?? context.filename;
      if (!filename || filename === "<input>" || filename === "<text>") return {};
      const root = path.resolve(cwd, settings.root ?? ".");
      const absoluteFile = path.resolve(cwd, filename);
      const scopes = settings.portableScopes?.filter((candidate) =>
        [candidate.layers.domain, candidate.layers.shared].some((layer) => layer && under(absoluteFile, path.resolve(root, layer))));
      if (!scopes?.length) return {};
      const observation = beginRuleObservation(context, { ruleId, executor });
      const resolve = createImportOrigins(settings, cwd, { includeTypes: true, onUnresolved: ({ specifier, reason }) =>
        observation.uncertain(`${specifier}: ${reason}`) });
      const report = (node: Node, specifier: string, dependencyPaths: readonly string[], packageName?: string) => {
        for (const scope of scopes) {
          const storePaths = (scope.reference?.nodes ?? []).filter((entry) => entry.owner === scope.name &&
            entry.module === "client-state" && entry.stateRole === "store")
            .map(({ path: target }) => target);
          const outcome = evaluatePortableDomainBoundary({
            ruleId,
            scope,
            importerPath: path.relative(root, absoluteFile).split(path.sep).join("/"),
            dependencySpecifier: packageName ?? specifier,
            dependencyPaths: dependencyPaths.map((file) => path.relative(root, file).split(path.sep).join("/")),
            libraryPackages: ruleId === "BOUNDARY-014" ? packageNames(scope, modules) : [],
            storePaths,
          });
          if (outcome.permission !== "forbidden") continue;
          context.report({ node, messageId: "violation" });
          return true;
        }
        return false;
      };
      const visitors = moduleDependencyVisitors((source, declaration) => {
        const specifier = staticModuleSpecifier(source);
        if (specifier === null) {
          observation.uncertain("The dependency address is not a static string.");
          return;
        }
        const names = importedNames(source, declaration);
        const origins = names.flatMap((name) => resolve(absoluteFile, specifier, name, importKind(source, declaration)));
        const localPaths = origins.flatMap((origin) => origin.file ? [origin.file] : []);
        const packages = origins.flatMap((origin) => origin.package ? [origin.package] : []);
        if (ruleId === "BOUNDARY-015") {
          report(source, specifier, localPaths);
          return;
        }
        if (packages.length) {
          for (const packageName of new Set(packages)) if (report(source, specifier, [], packageName)) break;
        } else report(source, specifier, localPaths);
      }, context);
      return { ...visitors, "Program:exit": () => observation.complete() };
    },
  };
}

/** Domain rules are owner-scoped and classify observed imports through the shared architecture contract. */
export const portableDomainBoundaryRules = Object.freeze({
  "portable-domain-state-boundary": rule("BOUNDARY-014", ["client-state", "ui-state", "workflow-state"]),
  "portable-domain-store-boundary": rule("BOUNDARY-015", ["client-state"]),
});
