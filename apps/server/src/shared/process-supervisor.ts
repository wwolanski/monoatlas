import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const SUPERVISOR_VERSION = "monoatlas.supervisor/v1";

function processInfo(pid: number) {
  try {
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return { parent: Number(fields[1]), group: Number(fields[2]), started: fields[19] };
    }
    const row = execFileSync("/bin/ps", ["-p", String(pid), "-o", "ppid=,pgid=,lstart="], {
      encoding: "utf8", timeout: 500, stdio: ["ignore", "pipe", "ignore"],
    });
    const [parent, group, ...started] = row.trim().split(/\s+/);
    return { parent: Number(parent), group: Number(group), started: started.join(" ") };
  } catch {
    return undefined;
  }
}

function ownedGroup(root: number, pid: number): string | undefined {
  const leader = processInfo(pid);
  if (!leader || leader.group !== pid || !leader.started) return undefined;
  let ancestor = leader.parent;
  for (let depth = 0; depth < 8 && ancestor > 1; depth += 1) {
    if (ancestor === root) return leader.started;
    ancestor = processInfo(ancestor)?.parent ?? 0;
  }
  return undefined;
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return false;
    throw error;
  }
}

function hasLiveMembers(pid: number): boolean {
  if (!signalGroup(pid, 0)) return false;
  // Orphan zombies may remain until init reaps them. They cannot run or spawn.
  const table = execFileSync("/bin/ps", ["-ax", "-o", "pgid=,stat="], {
    encoding: "utf8", timeout: 500, stdio: ["ignore", "pipe", "ignore"],
  });
  return table.split("\n").some((row) => {
    const [group, state] = row.trim().split(/\s+/);
    return Number(group) === pid && !state.startsWith("Z");
  });
}

async function reapGroup(pid: number, started?: string): Promise<boolean> {
  try {
    const current = processInfo(pid);
    if (current && (current.group !== pid || current.started !== started)) return false;
    if (!signalGroup(pid, "SIGKILL")) return true;
    for (const ms of [10, 40, 100, 250]) {
      await delay(ms);
      if (!hasLiveMembers(pid)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

// A direct kill is the last resort when taskkill cannot start or fails.
// It stops the command but cannot certify cleanup of all descendants.
export function monitorWindowsTermination(child: ChildProcess, tree: ChildProcess, signal: NodeJS.Signals): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (!ok && child.exitCode === null && child.signalCode === null) child.kill(signal);
      resolve(ok);
    };
    tree.once("error", () => finish(false));
    tree.once("close", (code) => finish(code === 0));
  });
}

export class ProcessSupervisor {
  private readonly child: ChildProcess;
  private readonly groups = new Map<number, string>();
  private closing?: Promise<boolean>;
  private readonly terminations: Promise<boolean>[] = [];
  private attached = false;

  get active(): boolean {
    return this.attached;
  }

  constructor(child: ChildProcess) {
    this.child = child;
  }

  receive(input: unknown, send: (frame: object) => void): boolean {
    if (!input || typeof input !== "object" || !("apiVersion" in input)
      || input.apiVersion !== SUPERVISOR_VERSION) return false;
    if ("type" in input && input.type === "ATTACH") {
      this.attached = true;
      return true;
    }
    if (this.closing || process.platform === "win32" || !this.child.pid
      || !("pid" in input) || !("type" in input) || typeof input.pid !== "number"
      || !Number.isSafeInteger(input.pid) || input.pid <= 1 || input.pid > 0x7fffffff) return true;
    const { pid, type } = input;
    if (type === "REGISTER") {
      const started = ownedGroup(this.child.pid, pid);
      const accepted = Boolean(started && !this.groups.has(pid));
      if (accepted && started) this.groups.set(pid, started);
      send({ apiVersion: SUPERVISOR_VERSION, type: "REGISTERED", pid, accepted });
    } else if (type === "RETIRE" && this.groups.has(pid)) {
      try {
        if (!hasLiveMembers(pid)) this.groups.delete(pid);
      } catch {
        // Keep ownership until process teardown can independently verify it.
      }
    }
    return true;
  }

  signal(force: boolean): void {
    const { pid } = this.child;
    if (!pid || this.closing) return;
    const signal = force ? "SIGKILL" : "SIGTERM";
    if (process.platform !== "win32") {
      try {
        signalGroup(pid, signal);
      } catch {
        this.child.kill(signal);
      }
      return;
    }
    const tree = spawn("taskkill", ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])],
      { stdio: "ignore", windowsHide: true, timeout: 3000 });
    this.terminations.push(monitorWindowsTermination(this.child, tree, signal));
  }

  close(): Promise<boolean> {
    if (!this.closing) {
      const pending = Array.from(this.groups, ([pid, started]) => reapGroup(pid, started));
      // The CLI leader has exited. Close surviving members even when they
      // inherited a pipe and are still preventing the child's close event.
      if (process.platform !== "win32" && this.child.pid) pending.push(reapGroup(this.child.pid));
      this.closing = Promise.all([...pending, ...this.terminations]).then((results) => results.every(Boolean));
    }
    return this.closing;
  }
}
