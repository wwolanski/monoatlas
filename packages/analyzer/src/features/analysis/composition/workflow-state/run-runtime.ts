import { createActor, toPromise } from "xstate";

import { AnalysisWorkflow } from "#src/features/analysis/application/state/workflows/run-machine.js";
import type { RunLifecycle, Terminal } from "#src/features/analysis/application/state/workflows/run-machine.types.js";

export async function runAnalysisLifecycle(ports: RunLifecycle): Promise<Terminal> {
  const { machine, result } = new AnalysisWorkflow(ports);
  const actor = createActor(machine);
  const abort = () => actor.send({ type: "CANCEL" });
  const subscription = actor.subscribe(({ value }) => {
    if (typeof value === "string") ports.transition?.(value);
  });
  const timer = ports.deadlineMs === undefined ? undefined : setTimeout(abort, Math.max(0, ports.deadlineMs - ports.now()));
  ports.signal?.addEventListener("abort", abort, { once: true });
  try {
    const done = toPromise(actor);
    actor.start();
    if (ports.signal?.aborted || (ports.deadlineMs !== undefined && ports.deadlineMs <= ports.now())) abort();
    await done;
    return result();
  } finally {
    clearTimeout(timer);
    ports.signal?.removeEventListener("abort", abort);
    subscription.unsubscribe();
    actor.stop();
  }
}
