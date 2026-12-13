import type { ProviderReply } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";

export type WorkEvent =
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
