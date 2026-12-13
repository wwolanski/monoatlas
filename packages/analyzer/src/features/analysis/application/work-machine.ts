import { setup } from "xstate";

import type { ProviderReply } from "#src/features/analysis/application/ports/out/provider-launch-port.js";

type WorkEvent =
  | { type: "ready" | "cancel" | "grant" | "expired" }
  | { type: "bypass"; blockedBy?: string }
  | { type: "reply"; reply: ProviderReply; attempt: number }
  | { type: "released"; protocolFault: boolean }
  | { type: "cleanupFailed" };

export interface WorkEffects {
  start(send: (event: WorkEvent) => void): void;
  stop(send: (event: WorkEvent) => void): void;
  accept(reply: ProviderReply): void;
  ignore(attempt: number): void;
  bypass(blockedBy?: string): void;
  finish(reason: "cancelled" | "timeout" | "cleanupFailed" | "protocolFault"): void;
  remaining(): number;
  cleanupRemaining(): number;
  retryDelay(): number;
  current(attempt: number): boolean;
  canRetry(): boolean;
  preventRetry(): void;
  eligible(): boolean;
}

const cancel = { target: "settled", actions: "cancel" } as const;
const expired = { target: "settled", actions: "timeout" } as const;
const cleanupFailed = { target: "settled", actions: "cleanupFailed" } as const;

// Use a separate cleanup state even on success. Terminating an invoked actor
// cannot establish that the worker and its descendants have actually exited.
export const workMachine = setup({
  types: {
    input: {} as WorkEffects,
    context: {} as WorkEffects,
    events: {} as WorkEvent,
  },
  guards: { replyExpired: ({ context }) => context.remaining() <= 0 },
  delays: {
    deadline: ({ context }) => context.remaining(),
    cleanupDeadline: ({ context }) => context.cleanupRemaining(),
    retryDelay: ({ context }) => context.retryDelay(),
  },
  actions: {
    cancel: ({ context }) => context.finish("cancelled"),
    timeout: ({ context }) => context.finish("timeout"),
    cleanupFailed: ({ context }) => context.finish("cleanupFailed"),
    ignore: ({ context, event }) => {
      if (event.type === "reply") context.ignore(event.attempt);
    },
  },
}).createMachine({
  id: "provider-work",
  context: ({ input }) => input,
  initial: "pending",
  on: { reply: { actions: "ignore" } },
  states: {
    pending: {
      on: {
        ready: "ready",
        bypass: { target: "settled", actions: ({ context, event }) => context.bypass(event.blockedBy) },
        cancel, expired,
      },
    },
    ready: {
      on: {
        grant: [
          { guard: ({ context }) => context.eligible(), target: "running" },
          { target: "settled" },
        ],
        cancel, expired,
      },
    },
    running: {
      entry: ({ context, self }) => context.start((event) => self.send(event)),
      after: { deadline: { target: "cleanup", actions: "timeout" } },
      on: {
        cancel: { target: "cleanup", actions: "cancel" },
        reply: [
          { guard: ({ context, event }) => !context.current(event.attempt), actions: "ignore" },
          {
            guard: "replyExpired",
            target: "cleanup", actions: ["timeout", "ignore"],
          },
          { target: "cleanup", actions: ({ context, event }) => context.accept(event.reply) },
        ],
      },
    },
    cleanup: {
      entry: ({ context, self }) => context.stop((event) => self.send(event)),
      after: { cleanupDeadline: cleanupFailed },
      on: {
        cleanupFailed,
        cancel: { actions: ({ context }) => context.preventRetry() },
        released: [
          {
            guard: ({ event }) => event.protocolFault,
            target: "settled", actions: ({ context }) => context.finish("protocolFault"),
          },
          { guard: ({ context }) => context.canRetry(), target: "retryWait" },
          { target: "settled" },
        ],
      },
    },
    retryWait: {
      after: {
        retryDelay: [
          { guard: ({ context }) => context.eligible(), target: "ready" },
          { target: "settled" },
        ],
      },
      on: { cancel, expired },
    },
    settled: { type: "final" },
  },
});
