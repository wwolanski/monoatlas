import path from "node:path";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/adapters/out/eslint/execution-observation.js";
import { coreIoVisitors } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/core-io-visitors.js";
import { stateContext } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-context.js";
import {
  evaluateCorePolicyEffect,
  evaluatePackageCoreBoundary,
  packageCoreBoundaryRuleIds,
} from "#src/features/architecture/domain/core-boundary-contract.js";
import { createImportOrigins } from "#src/features/repository/infrastructure/adapters/out/import-origins.js";
import { moduleDependencyVisitors } from "#src/features/repository/infrastructure/adapters/out/module-dependency-visitors.js";
import { staticModuleSpecifier } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";
import { packageRoleContext } from "#src/features/repository/infrastructure/adapters/out/package-context.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

function dependencyVisitors(context, state, report, uncertain) {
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
    const specifiers = declaration.specifiers ?? [];
    const kind = declaration.type === "TSImportType" || declaration.importKind === "type" ||
      declaration.exportKind === "type" || specifiers.length > 0 && specifiers.every((specifier) =>
        specifier.importKind === "type" || specifier.exportKind === "type")
      ? "type" : "value";
    const names = parent.specifiers?.length ? parent.specifiers.map((item) =>
      item.type === "ImportDefaultSpecifier" ? "default"
        : item.type === "ImportNamespaceSpecifier" ? "*"
          : item.imported?.name ?? item.imported?.value ?? item.local?.name ?? "*") : ["*"];
    const packages = new Set(names.flatMap((name) => resolve(state.filename, specifier, name, kind))
      .map((origin) => origin.package).filter(Boolean));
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
      visitors.ImportExpression(node);
    },
  };
}

function rule(ruleId, kind, { packageOnly = false, packageExecutorRule = null } = {}) {
  const definition = Object.values(lintMessageRegistry.architecture).find((entry) => entry.code === ruleId);
  return {
    meta: {
      type: "problem", schema: [], docs: { description: definition.summary },
      messages: { violation: definition.message },
    },
    create(context) {
      const settings = context.settings?.monoatlas ?? {};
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
      if (!packageApplies && !active.length) return {};
      const executor = packageOnly
        ? definition.executors.find(({ rule }) => rule === packageExecutorRule)
        : definition.executors[0];
      const observation = beginRuleObservation(context, { ruleId, executor });
      const report = (node, facts) => {
        const packageViolation = packageApplies &&
          evaluatePackageCoreBoundary(ruleId, packageRole, facts).permission === "forbidden";
        const featureViolation = active.some((effect) =>
          evaluateCorePolicyEffect(effect, { ...input, facts }).permission === "forbidden");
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
});
