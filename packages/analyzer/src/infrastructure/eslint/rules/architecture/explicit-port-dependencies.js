import path from "node:path";
import { architectureDecisionCatalog } from "#src/domain/architecture/decisions.js";
import { evaluateExplicitPortDependencyEffect } from "#src/domain/architecture/explicit-port-contract.js";
import { resolvePolicyEffectMetadata } from "#src/domain/architecture/policy-effect-metadata.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/index.js";
import { beginRuleObservation } from "#src/infrastructure/eslint/execution-observation.js";
import { stateContext } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { moduleDependencyVisitors } from "#src/infrastructure/repository/module-dependency-visitors.js";
import { isRelativeSpecifier, resolveModuleSpecifier, staticModuleSpecifier } from "#src/infrastructure/repository/module-specifier-resolver.js";

const RULE_ID = "BOUNDARY-039";
const EFFECT_ID = "explicit-port-dependencies";

function repositoryPath(target, state) {
  const repositoryRoot = path.resolve(state.cwd, state.settings.root ?? ".");
  const relative = path.relative(repositoryRoot, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/");
}

function targetInApplication(reference, owner, targetPath) {
  const application = reference.nodes.find((node) => node.owner === owner && node.nodeId === "feature.application");
  return application && (targetPath === application.path || targetPath.startsWith(`${application.path}/`));
}

function mayBeLocalSpecifier(specifier, settings) {
  const alias = typeof settings.alias === "string" ? settings.alias : "@";
  return isRelativeSpecifier(specifier) || specifier.startsWith("#") || specifier === alias || specifier.startsWith(`${alias}/`);
}

function rule() {
  const definition = Object.values(lintMessageRegistry.architecture).find((entry) => entry.code === RULE_ID);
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
      const effects = resolvePolicyEffectMetadata(architectureDecisionCatalog, [state.reference]).effects
        .filter((effect) => effect.definitionId === EFFECT_ID && effect.checks.some((check) => check.rule === RULE_ID));
      const active = effects.filter((effect) => effect.applicability === "applicable" &&
        evaluateExplicitPortDependencyEffect(effect, { reference: state.reference, node: state.node }).permission === "conditional");
      if (!active.length) return {};

      const observation = beginRuleObservation(context, { ruleId: RULE_ID, executor: definition.executors[0] });
      const inspect = (source) => {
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
        const owner = state.node.owner;
        if (!targetInApplication(state.reference, owner, targetPath)) return;
        const facts = { targetPath };
        if (active.some((effect) => evaluateExplicitPortDependencyEffect(effect, {
          reference: state.reference,
          node: state.node,
          path: state.node.path,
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
          visitors.ImportExpression(node);
        },
        "Program:exit": () => observation.complete(),
      };
    },
  };
}

export const explicitPortDependencyRules = Object.freeze({
  "explicit-port-dependencies": rule(),
});
