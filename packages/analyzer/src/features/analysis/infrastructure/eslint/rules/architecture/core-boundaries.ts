import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { coreIoVisitors, coreProcessEnvironmentVisitors } from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-io-visitors.js";
import { stateContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Context, Listeners, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  evaluateCorePolicyEffect,
  evaluatePackageCoreBoundary,
  packageCoreBoundaryRuleIds,
} from "#src/features/architecture/index.js";
import { packageRoleContext } from "#src/features/repository/observations.js";
import { createImportOrigins, staticModuleSpecifier } from "#src/features/repository/typescript.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

type DependencyFact = { dependencyPackage: string; dependencySpecifier: string };

function dependencyVisitors(
  context: Context,
  state: Pick<State, "settings" | "cwd" | "filename">,
  report: (node: Node, facts: DependencyFact) => boolean,
  uncertain: (reason: string) => void,
): Listeners {
  const resolve = createImportOrigins(state.settings, state.cwd, {
    includeTypes: true,
    onUnresolved: ({ specifier, reason }) => uncertain(`${specifier}: ${reason}`),
  });
  const visitors = moduleDependencyVisitors((source, declaration) => {
    const specifier = staticModuleSpecifier(source);
    if (specifier === null) {
      uncertain("The dependency address is not a static string.");
      return;
    }
    const parent = source.parent;
    const specifiers = "specifiers" in declaration ? declaration.specifiers : [];
    const kind = declaration.type === AST_NODE_TYPES.TSImportType || "importKind" in declaration && declaration.importKind === "type" ||
      "exportKind" in declaration && declaration.exportKind === "type" || specifiers.length > 0 && specifiers.every((specifier) =>
        "importKind" in specifier && specifier.importKind === "type" || "exportKind" in specifier && specifier.exportKind === "type")
      ? "type" : "value";
    const names = parent && "specifiers" in parent && parent.specifiers.length ? parent.specifiers.map((item) =>
      item.type === AST_NODE_TYPES.ImportDefaultSpecifier ? "default"
        : item.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? "*"
          : "imported" in item ? item.imported.type === AST_NODE_TYPES.Identifier ? item.imported.name : item.imported.value
            : item.local.type === AST_NODE_TYPES.Identifier ? item.local.name : "*") : ["*"];
    const packages = new Set(names.flatMap((name) => resolve(state.filename, specifier, name, kind))
      .map((origin) => origin.package).filter((name): name is string => !!name));
    packages.add(specifier);
    // One address can forward several symbols from the same forbidden package.
    // The requirement is one dependency edge, irrespective of symbol count.
    for (const dependencyPackage of packages) {
      if (report(source, { dependencyPackage, dependencySpecifier: dependencyPackage })) break;
    }
  }, context);
  return {
    ...visitors,
    ImportExpression(node) {
      if (staticModuleSpecifier(node.source) === null) uncertain("The dynamic import address is not a static string.");
      visitors.ImportExpression?.(node);
    },
  };
}

function rule(ruleId: string, kind: "dependency" | "io" | "environment", { packageOnly = false, packageExecutorRule = null }: { packageOnly?: boolean; packageExecutorRule?: string | null } = {}): Rule {
  const definition = Object.values(lintMessageRegistry.architecture).find((entry) => entry.code === ruleId)!;
  return {
    meta: {
      type: "problem", schema: [], docs: { description: definition.summary },
      messages: { violation: definition.message },
    },
    create(context) {
      const settings = ruleSettings(context);
      const cwd = context.cwd ?? process.cwd();
      const filename = context.physicalFilename ?? context.filename;
      const packageRole = packageRoleContext(filename, settings, cwd);
      const packageApplies = packageRole && packageCoreBoundaryRuleIds(packageRole.role).includes(ruleId) &&
        !["out-of-scope", "unknown", "unsupported"]
          .includes(evaluatePackageCoreBoundary(ruleId, packageRole).permission);

      const state = packageOnly ? null : stateContext(context);
      const effects = state?.node
        ? state.effectMetadata.effects
          .filter((effect) => effect.checks.some((check) => check.rule === ruleId))
        : [];
      const input = state?.node ? { reference: state.reference, node: state.node } : null;
      const active = input ? effects.filter((effect) => !["out-of-scope", "unknown", "unsupported"]
        .includes(evaluateCorePolicyEffect(effect, input).permission)) : [];
      const processEnvironmentDefinition = ruleId === "BOUNDARY-049" ? "domain-process-environment"
        : ruleId === "BOUNDARY-050" ? "application-process-environment" : null;
      const processEnvironmentApplies = Boolean(processEnvironmentDefinition && state?.node &&
        (ruleId === "BOUNDARY-049" ? state.node.role === "domain" : state.node.role === "application" || state.node.role === "state"));
      if (!packageApplies && !active.length && !processEnvironmentApplies) return {};
      const executor = packageOnly
        ? definition.executors.find(({ rule }) => rule === packageExecutorRule)
        : definition.executors[0];
      const observation = beginRuleObservation(context, { ruleId, executor });
      const report = (node: Node, facts: DependencyFact | { directIo: true; api: string; kind: string } | { processEnvironment: true }) => {
        const packageViolation = packageApplies &&
          evaluatePackageCoreBoundary(ruleId, packageRole, facts).permission === "forbidden";
        const featureViolation = active.some((effect) =>
          evaluateCorePolicyEffect(effect, { ...input, facts }).permission === "forbidden") ||
          processEnvironmentApplies && Boolean(processEnvironmentDefinition) && evaluateCorePolicyEffect({
            definitionId: processEnvironmentDefinition!, owner: state!.node!.owner, applicability: "applicable",
          }, { ...input, facts }).permission === "forbidden";
        if (!packageViolation && !featureViolation) return false;
        context.report({ node, messageId: "violation" });
        return true;
      };
      const visitors = kind === "dependency"
        ? dependencyVisitors(context, state ?? {
          settings,
          cwd,
          filename: path.resolve(cwd, filename),
        }, report, (reason) => observation.uncertain(reason))
        : kind === "environment"
          ? coreProcessEnvironmentVisitors(context, (node, facts) => report(node, { ...facts }))
          : coreIoVisitors(context, (node, facts) => report(node, { ...facts, directIo: true }),
          (_node, reason) => observation.uncertain(reason));
      return { ...visitors, "Program:exit": () => observation.complete() };
    },
  };
}

export const coreBoundaryRules = Object.freeze({
  "package-domain-presentation-boundary": rule("BOUNDARY-011", "dependency", {
    packageOnly: true,
    packageExecutorRule: "local/package-domain-presentation-boundary",
  }),
  "package-domain-infrastructure-boundary": rule("BOUNDARY-012", "dependency", {
    packageOnly: true,
    packageExecutorRule: "local/package-domain-infrastructure-boundary",
  }),
  "application-presentation-boundary": rule("BOUNDARY-035", "dependency"),
  "application-transport-boundary": rule("BOUNDARY-036", "dependency"),
  "core-direct-io": rule("BOUNDARY-037", "io"),
  "application-direct-io": rule("BOUNDARY-038", "io"),
  "domain-process-environment": rule("BOUNDARY-049", "environment", {
    packageExecutorRule: "local/domain-process-environment",
  }),
  "application-process-environment": rule("BOUNDARY-050", "environment", {
    packageExecutorRule: "local/application-process-environment",
  }),
});
