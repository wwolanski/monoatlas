import fc from "fast-check";
import { expect, it } from "vitest";
import { createActor } from "xstate";
import { getShortestPaths } from "xstate/graph";

import { analysisStages } from "#src/features/analysis/application/stages.js";
import { workMachine } from "#src/features/analysis/application/state/workflows/work-machine.js";
import type { WorkEffects } from "#src/features/analysis/application/state/workflows/work-machine.types.js";

const reply = { type: "reply", attempt: 1, reply: { id: "tools", output: {} } } as const;
const released = { type: "released", protocolFault: false } as const;

function effects(): WorkEffects {
  return {
    remaining: () => 10, cleanupRemaining: () => 10, retryDelay: () => 1,
    eligible: () => true, current: (attempt) => attempt === 1, canRetry: () => false,
    start() {}, stop() {}, preventRetry() {}, accept() {}, finish() {}, ignore() {}, bypass() {},
  };
}

it("generates shortest paths to every state in the bounded retry model", () => {
  const paths = getShortestPaths(workMachine, {
    input: { ...effects(), canRetry: () => true },
    serializeState: (state) => String(state.value),
    events: [{ type: "ready" }, { type: "grant" }, reply, released, { type: "cancel" }],
  });
  expect(paths.map(({ state }) => state.value).sort()).toEqual(Object.keys(workMachine.states).sort());
});

const stagesByProducer = {
  repository: ["workspace-graph", "operation-contracts", "extension-realization", "port-realization", "package-ports-and-adapters", "codegraph-source-index"],
  tools: ["lint", "dead-code", "type-locality", "configuration-anchors", "library-dependencies"],
  clients: ["client-testing", "react-platform", "reference-structure", "style-policy", "source-directory", "file-lines", "test-public-api"],
  servers: ["server-architecture", "port-adapter-bindings"],
  system: ["system-contract"],
  "testing-static": ["testing-system"],
  "typecheck-project": ["typecheck"],
};

it("requires a producer in the execution inventory for every stage", () => {
  expect(Object.values(stagesByProducer).flat().sort()).toEqual(analysisStages.map(({ id }) => id).sort());
});

const commands = fc.array(fc.constantFrom("tick", "reply", "duplicate", "cancel", "release"), { maxLength: 18 });
const schedule = { seed: 420013, numRuns: 120 };

// Reference model with a single lease and a 10 ms deadline. The clock deliberately
// withholds timer callbacks so receipt must independently check the deadline.
function invariant(machine: typeof workMachine, duplicateSettlement = false) {
  return fc.property(commands, (steps) => {
    let now = 0;
    let accepted = 0;
    let settled = 0;
    let cleanup = 0;
    let expected: "pending" | "accepted" | "cancelled" | "expired" = "pending";
    let releasedLease = false;
    const actor = createActor(machine, {
      clock: { setTimeout: () => 0, clearTimeout() {} },
      input: { ...effects(), remaining: () => Math.max(0, 10 - now),
        stop() { cleanup++; }, accept() { accepted++; } },
    });
    actor.subscribe((snapshot) => {
      if (snapshot.status === "done") settled += duplicateSettlement ? 2 : 1;
    });
    actor.start();
    actor.send({ type: "ready" });
    actor.send({ type: "grant" });
    try {
      for (const step of steps) {
        if (step === "tick") now += 10;
        else if (step === "release") {
          if (expected !== "pending") releasedLease = true;
          actor.send(released);
        } else if (step === "cancel") {
          if (expected === "pending") expected = "cancelled";
          actor.send({ type: "cancel" });
        } else {
          if (expected === "pending") expected = now < 10 ? "accepted" : "expired";
          actor.send(reply);
          if (step === "duplicate") actor.send(reply);
        }
        if (accepted !== Number(expected === "accepted") || cleanup !== Number(expected !== "pending") ||
          settled !== Number(releasedLease)) return false;
      }
      return true;
    } finally { actor.stop(); }
  });
}

it("accepts at most one current reply per lease under duplicate, late and cancelled delivery", () => {
  expect(() => fc.assert(invariant(workMachine), schedule)).not.toThrow();
});

it.each(["late-reply", "second-settlement"])("shrinks and replays a deliberately broken %s guard", (fault) => {
  const broken = fault === "late-reply" ? workMachine.provide({ guards: { replyExpired: () => false } }) : workMachine;
  const property = invariant(broken, fault === "second-settlement");
  const failure = fc.check(property, schedule);
  if (!failure.failed || !failure.counterexamplePath) throw new Error("The generated test did not expose the injected defect.");
  const replay = { seed: failure.seed, path: failure.counterexamplePath, endOnFailure: true };
  expect(fc.check(property, replay).counterexample).toEqual(failure.counterexample);
  expect(failure.counterexample?.[0]).toHaveLength(2);
  expect(fc.check(invariant(workMachine), replay).failed).toBe(false);
});
