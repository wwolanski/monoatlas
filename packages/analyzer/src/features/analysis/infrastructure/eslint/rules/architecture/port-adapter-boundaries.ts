import path from "node:path";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { stateContext } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { State } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import type { Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import {
  directionalPortAdapterDependencyIds, directionalPortAdapterRules, evaluatePortAdapterEffect,
  portAdapterFilenameRules, portAdapterSourceFile,
} from "#src/features/architecture/contracts.js";
import {
  collectPortAdapterFacts, isRelativeSpecifier, resolveModuleSpecifier, staticModuleSpecifier, type SemanticPortTypes,
} from "#src/features/repository/typescript.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

import type { TSESTree } from "@typescript-eslint/utils";

const requirements: Readonly<Record<string, { ruleId: string; sourceRoles?: string[] }>> = Object.freeze({
  "port-application-dependencies": { ruleId: "BOUNDARY-040", sourceRoles: ["application"] },
  "technical-application-dependencies": { ruleId: "BOUNDARY-041", sourceRoles: ["infrastructure"] },
  "adapter-privacy": { ruleId: "BOUNDARY-042" },
  ...Object.fromEntries(directionalPortAdapterDependencyIds.map((id) => [id, { ruleId: directionalPortAdapterRules[id as keyof typeof directionalPortAdapterRules] }])),
});

function repositoryPath(target: string, state: State) {
  const repositoryRoot = path.resolve(state.cwd, state.settings.root ?? ".");
  const relative = path.relative(repositoryRoot, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/");
}

function mayBeLocalSpecifier(specifier: string, settings: State["settings"]) {
  const alias = typeof settings.alias === "string" ? settings.alias : "@";
  return isRelativeSpecifier(specifier) || specifier.startsWith("#") || specifier === alias || specifier.startsWith(`${alias}/`);
}

function configuredEffects(metadata: State["effectMetadata"], definitionId: string, ruleId: string) {
  return metadata.effects
    .filter((effect) => effect.definitionId === definitionId && effect.checks.some((check) => check.rule === ruleId));
}

function dependencyRule(effectId: string): Rule {
  const requirement = requirements[effectId];
  const { ruleId } = requirement;
  const definition = Object.values(lintMessageRegistry.architecture).find((entry) => entry.code === ruleId)!;
  return {
    meta: {
      type: "problem",
      schema: [],
      docs: { description: definition.summary },
      messages: { violation: definition.message },
    },
    create(context) {
      const state = stateContext(context);
      if (!state?.node || requirement.sourceRoles && !requirement.sourceRoles.includes(state.node.role)) return {};
      const active = configuredEffects(state.effectMetadata, effectId, ruleId)
        .filter((effect) => effect.applicability === "applicable");
      if (!active.length) return {};
      const sourcePath = repositoryPath(state.filename, state);
      if (!sourcePath) return {};
      if (effectId !== "adapter-privacy" && active.every((effect) =>
        evaluatePortAdapterEffect(effect, {
          reference: state.reference,
          node: state.node,
          path: sourcePath,
          facts: {},
        }).permission === "out-of-scope")) return {};

      const observation = beginRuleObservation(context, { ruleId, executor: definition.executors[0] });
      const inspect = (source: Node) => {
        const specifier = staticModuleSpecifier(source);
        if (specifier === null) {
          observation.uncertain("The dependency address is not a static string.");
          return;
        }
        const resolution = resolveModuleSpecifier({
          importerPath: state.filename,
          specifier,
          settings: state.settings,
          cwd: state.cwd,
        });
        if (!resolution) {
          if (mayBeLocalSpecifier(specifier, state.settings)) observation.uncertain(`${specifier}: the local dependency address could not be resolved.`);
          return;
        }
        if (!resolution.unresolved) return;
        if (!resolution.target) {
          observation.uncertain(`${specifier}: the local dependency target has no unique resolved source.`);
          return;
        }
        const targetPath = repositoryPath(resolution.target, state);
        if (!targetPath) return;
        const facts = { targetPath };
        if (active.some((effect) => evaluatePortAdapterEffect(effect, {
          reference: state.reference,
          node: state.node,
          path: sourcePath,
          facts,
        }).permission === "forbidden")) {
          context.report({ node: source, messageId: "violation" });
        }
      };
      const visitors = moduleDependencyVisitors(inspect, context);
      return {
        ...visitors,
        ImportExpression(node) {
          if (staticModuleSpecifier(node.source) === null) {
            observation.uncertain("The dynamic import address is not a static string.");
            return;
          }
          visitors.ImportExpression?.(node);
        },
        "Program:exit": () => observation.complete(),
      };
    },
  };
}

function sourceLocation(location: TSESTree.SourceLocation | { line?: number; column?: number } | null | undefined) {
  if (!location || typeof location !== "object") return null;
  if ("start" in location) return location;
  if (location.line !== undefined && location.column !== undefined && Number.isInteger(location.line) && Number.isInteger(location.column)) {
    const column = Math.max(0, location.column - 1);
    return { start: { line: location.line, column }, end: { line: location.line, column: column + 1 } };
  }
  return null;
}

function adapterPointRule(effectId: string, ruleId: string): Rule {
  const definition = Object.values(lintMessageRegistry.architecture).find((entry) => entry.code === ruleId)!;
  return {
    meta: {
      type: "problem",
      schema: [],
      docs: { description: definition.summary },
      messages: { violation: definition.message },
    },
    create(context) {
      const state = stateContext(context);
      if (!state?.node || state.node.role !== "infrastructure") return {};
      const relativeFilename = repositoryPath(state.filename, state);
      if (!relativeFilename) return {};
      const active = configuredEffects(state.effectMetadata, effectId, ruleId)
        .filter((effect) => effect.applicability === "applicable" && evaluatePortAdapterEffect(effect, {
          reference: state.reference, node: state.node, path: relativeFilename,
        }).permission !== "out-of-scope");
      if (!active.length) return {};

      const observation = beginRuleObservation(context, { ruleId, executor: definition.executors[0] });
      const absoluteFilename = path.resolve(state.filename);
      const root = path.resolve(state.cwd, state.settings.root ?? ".");
      const graph = collectPortAdapterFacts({
        root,
        settings: state.settings,
        semanticPortTypes: state.settings.resolverContext?.cache<SemanticPortTypes | undefined>("semantic-port-types", () => undefined),
        references: [state.reference],
        files: [absoluteFilename],
        sources: new Map([[absoluteFilename, context.sourceCode.text]]),
      });
      if (graph.status !== "observed") {
        observation.uncertain("Adapter and port declarations could not be fully resolved for this source file.");
      }
      for (const item of graph.unknown ?? []) {
        observation.uncertain(typeof item === "string" ? item : item?.reason ?? "A port-adapter fact could not be resolved.");
      }
      for (const point of graph.adapterPoints ?? []) {
        if (point.status === "unknown") {
          observation.uncertain(point.reason ?? `The exported adapter point ${point.name} could not be resolved.`);
          continue;
        }
        const evaluations = active.map((effect) => evaluatePortAdapterEffect(effect, {
          reference: state.reference,
          node: state.node,
          path: relativeFilename,
          facts: { adapterPoint: point },
        }));
        for (const evaluation of evaluations.filter((entry) => entry.permission === "unknown")) {
          observation.uncertain(evaluation.reason);
        }
        if (!evaluations.some((entry) => entry.permission === "forbidden")) continue;
        const loc = sourceLocation(point.location);
        context.report({ ...(loc ? { loc } : { node: context.sourceCode.ast }), messageId: "violation", data: { name: point.name } });
      }
      observation.complete();
      return {};
    },
  };
}

function portAdapterPlacementRule(effectId: string, ruleId: string): Rule {
  const definition = Object.values(lintMessageRegistry.architecture).find((entry) => entry.code === ruleId)!;
  return {
    meta: {
      type: "problem",
      schema: [],
      docs: { description: definition.summary },
      messages: { violation: definition.message },
    },
    create(context) {
      const state = stateContext(context);
      if (!state?.node || !portAdapterSourceFile(state.filename)) return {};
      const relativeFilename = repositoryPath(state.filename, state);
      if (!relativeFilename) return {};
      const evaluations = configuredEffects(state.effectMetadata, effectId, ruleId)
        .filter((effect) => effect.applicability === "applicable")
        .map((effect) => evaluatePortAdapterEffect(effect, {
          reference: state.reference, node: state.node, path: relativeFilename, facts: { sourceFile: true },
        }));
      if (evaluations.every(({ permission }) => permission === "out-of-scope")) return {};
      const observation = beginRuleObservation(context, { ruleId, executor: definition.executors[0] });
      return {
        Program(node) {
          if (evaluations.some(({ permission }) => permission === "forbidden")) context.report({ node, messageId: "violation" });
        },
        "Program:exit": () => observation.complete(),
      };
    },
  };
}

export const portAdapterBoundaryRules = Object.freeze({
  "port-application-dependencies": dependencyRule("port-application-dependencies"),
  "technical-application-dependencies": dependencyRule("technical-application-dependencies"),
  "adapter-privacy": dependencyRule("adapter-privacy"),
  "adapter-port-declaration": adapterPointRule("adapter-port-declaration", "API-006"),
  ...Object.fromEntries(directionalPortAdapterDependencyIds.map((id) => [id, dependencyRule(id)])),
  "port-adapter-direction-placement": portAdapterPlacementRule("port-adapter-direction-placement", "STRUCTURE-008"),
  "inbound-adapter-port-declaration": adapterPointRule("inbound-adapter-port-declaration", "API-010"),
  ...Object.fromEntries(Object.entries(portAdapterFilenameRules).map(([id, { ruleId }]) => [id, portAdapterPlacementRule(id, ruleId)])),
});
