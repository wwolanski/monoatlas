import path from "node:path";

import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import type { Context, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { importedApi, machineCall, setupCall, unwrap } from "#src/features/analysis/infrastructure/eslint/rules/xstate/ast.js";
import { initialState, transitionTarget, uniqueStateId, validStateConfig, synchronousGuard, implementationGuards, v5Config, noEventlessLoop } from "#src/features/analysis/infrastructure/eslint/rules/xstate/checks.js";
import type { Report } from "#src/features/analysis/infrastructure/eslint/rules/xstate/checks.types.js";
import { machineTree } from "#src/features/analysis/infrastructure/eslint/rules/xstate/machine.js";
import { isRuleEnabled } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

function observe(context: Context, name: string, controls: object, root: string) {
  const relative = path.relative(root, context.physicalFilename ?? context.filename).split(path.sep).join("/");
  const observations = Object.values(lintMessageRegistry.xstate).flatMap(({ code, executors }) => {
    const executor = executors.find((entry) => entry.rule === "monoatlas-xstate/" + name);
    return executor && isRuleEnabled(controls, code, relative) ? [beginRuleObservation(context, { ruleId: code, executor })] : [];
  });
  return {
    complete: () => observations.forEach((entry) => entry.complete()),
    uncertain: (reason: string) => observations.forEach((entry) => entry.uncertain(reason)),
  };
}

const definitions: Record<string, [typeof initialState, Record<string, string>]> = {
  "initial-state": [initialState, {
    missing: "Choose initial for this compound state from its direct child states; the workflow cannot start without an initial child.",
    invalid: "Initial state '{{target}}' is not a direct child. Set initial to the intended declared child state.",
  }],
  "transition-target": [transitionTarget, {
    invalid: "Transition target '{{target}}' does not resolve in this machine. Use a declared sibling, .child path, or #stateId; root transitions need .child or #stateId.",
  }],
  "unique-state-id": [uniqueStateId, {
    duplicate: "State ID '{{id}}' is already used in this machine. Give the states distinct IDs and update their #id targets.",
  }],
  "valid-state-config": [validStateConfig, {
    final: "Final states cannot own '{{field}}' transitions. Put follow-up behavior on the parent's onDone; use a non-final state when retry or cancellation remains available.",
    onDone: "State onDone requires a compound or parallel state. Handle actor completion inside invoke.onDone, or handle a child final state on its parent.",
  }],
  "synchronous-guard": [synchronousGuard, {
    async: "XState guards must return a synchronous boolean. Run asynchronous work in an invoked actor and transition through onDone/onError; guard on the resulting context or event.",
  }],
  "v5-config": [v5Config, {
    obsolete: "'{{field}}' is a removed XState v4 option. {{replacement}}",
    eventless: "Use always for an eventless transition in XState v5, preserving its guard, actions and target.",
  }],
  "no-eventless-loop": [noEventlessLoop, {
    loop: "This first unconditional always transition keeps the same atomic state active and repeats without an event. Add a terminating guard, move to a different state, or run one-time work in entry.",
  }],
};

function machineRule(controls: object, root: string, name: string, check: typeof initialState, messages: Record<string, string>): Rule {
  return {
    meta: { type: "problem", schema: [], docs: { description: `Check XState v5 ${name}.` }, messages },
    create(context) {
      const observation = observe(context, name, controls, root);
      const reported = new WeakSet();
      const report: Report = (node, messageId, data) => {
        if (reported.has(node)) return;
        reported.add(node);
        context.report({ node, messageId, data });
      };
      return {
        "Program:exit": observation.complete,
        CallExpression(node) {
          if (name === "synchronous-guard" && importedApi(context, node.callee) === "setup") implementationGuards(context, node.arguments[0], report);
          if (!machineCall(context, node)) return;
          const config = unwrap(node.arguments[0]);
          if (config?.type !== AST_NODE_TYPES.ObjectExpression) {
            observation.uncertain("The XState machine configuration is not an inline object.");
            return;
          }
          if (config.properties.some((entry) => entry.type === AST_NODE_TYPES.SpreadElement)) {
            observation.uncertain("Spread properties can supply additional XState machine configuration.");
          }
          check(context, machineTree(config), report);
          if (name === "synchronous-guard") {
            implementationGuards(context, node.arguments[1], report);
            if (node.callee.type === AST_NODE_TYPES.MemberExpression) implementationGuards(context, setupCall(context, node.callee.object)?.arguments[0], report);
          }
        },
      };
    },
  };
}

const ACTION_CREATORS = new Set(["assign", "raise", "sendTo", "sendParent", "forwardTo", "cancel", "stopChild", "spawnChild", "enqueueActions", "emit", "log"]);

const discardedAction: Rule = {
  meta: {
    type: "problem", schema: [], docs: { description: "Execute XState action descriptions through the actor runtime." },
    messages: { discarded: "XState {{action}} creates an action description; discarding it does not execute the action. Put it directly in entry, exit or transition actions, or use enqueueActions with enqueue.{{action}} where supported." },
  },
  create(context) {
    const observation = observe(context, "no-discarded-action", {}, context.cwd);
    return { "Program:exit": observation.complete, ExpressionStatement(node) {
      const call = unwrap(node.expression);
      if (call?.type !== AST_NODE_TYPES.CallExpression) return;
      const action = importedApi(context, call.callee);
      if (action && ACTION_CREATORS.has(action)) context.report({ node: call, messageId: "discarded", data: { action } });
    } };
  },
};

export function createXstateRules(controls: object = {}, root = process.cwd()): Record<string, Rule> {
  const rules = Object.entries(definitions).map(([name, [check, messages]]) =>
    [name, machineRule(controls, root, name, check, messages)] as const);
  return { ...Object.fromEntries(rules), "no-discarded-action": discardedAction };
}

export const xstateRules = createXstateRules();
