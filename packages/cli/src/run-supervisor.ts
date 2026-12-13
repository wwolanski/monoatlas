import type { ChildProcess } from "node:child_process";

const apiVersion = "monoatlas.supervisor/v1";

export interface WorkerSupervisor {
  register(pid: number): Promise<void>;
  retire(pid: number): void;
}

export type SendMessage = (message: object, done: (error: Error | null) => void) => boolean;

export const sendMessage: SendMessage = (message, done) => {
  try {
    if (process.connected && process.send) return process.send(message, done);
  } catch {
    // The parent can disconnect between checking connected and writing.
  }
  done(new Error("Supervisor disconnected"));
  return false;
};

function isFrame(value: unknown): value is { apiVersion: string; type: string; pid: number } {
  return typeof value === "object" && value !== null && "apiVersion" in value && value.apiVersion === apiVersion &&
    "type" in value && typeof value.type === "string" && "pid" in value && typeof value.pid === "number" &&
    Number.isSafeInteger(value.pid) && value.pid > 1;
}

// A successful send only means the local pipe accepted the registration.
// Dispatch waits for a separate ownership check by the process supervisor.
export function createSupervisor(send: SendMessage = sendMessage): WorkerSupervisor & { close(): void } {
  const waiting = new Map<number, (accepted: boolean) => void>();
  const live = new Set<number>();
  const receive = (message: unknown) => {
    if (isFrame(message) && message.type === "REGISTERED" && "accepted" in message) {
      waiting.get(message.pid)?.(message.accepted === true);
    }
  };
  const disconnect = () => {
    for (const complete of waiting.values()) complete(false);
  };
  process.on("message", receive);
  process.on("disconnect", disconnect);
  return {
    register(pid: number) {
      return new Promise<void>((resolve, reject) => {
        if (waiting.has(pid) || live.has(pid)) return reject(new Error("Duplicate worker registration"));
        const timer = setTimeout(() => complete(false), 1000);
        const complete = (accepted: boolean) => {
          if (waiting.get(pid) !== complete) return;
          clearTimeout(timer);
          waiting.delete(pid);
          if (!accepted) return reject(new Error("Worker registration failed"));
          live.add(pid);
          resolve();
        };
        waiting.set(pid, complete);
        send({ apiVersion, type: "REGISTER", pid }, (error) => { if (error) complete(false); });
      });
    },
    retire(pid: number) {
      if (live.delete(pid)) send({ apiVersion, type: "RETIRE", pid }, () => {});
    },
    close() {
      process.off("message", receive);
      process.off("disconnect", disconnect);
      disconnect();
    },
  };
}

export function relayWatchSupervisor(child: ChildProcess, supervisor: WorkerSupervisor): void {
  const owned = new Set<number>();
  child.on("message", (frame: unknown) => {
    if (!isFrame(frame)) return;
    const { type, pid } = frame;
    if (type === "RETIRE" && owned.delete(pid)) supervisor.retire(pid);
    if (type !== "REGISTER") return;
    const reply = (accepted: boolean) => {
      if (accepted) owned.add(pid);
      if (child.connected) child.send({ apiVersion, type: "REGISTERED", pid, accepted }, () => {});
    };
    void supervisor.register(pid).then(() => reply(true), () => reply(false));
  });
}
