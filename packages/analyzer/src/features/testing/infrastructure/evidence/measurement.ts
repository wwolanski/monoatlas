import { readFile, readdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";

type Host = Awaited<ReturnType<typeof readHostMetrics>>;
type Counters = Record<string, number | null>;
interface ProgressEvent { phase: string; status: string; durationMs?: number; [key: string]: unknown }

type PhaseMetrics = {
  phase: string; durationMs: number; cpuUserMicros: number; cpuSystemMicros: number; rssBeforeBytes: number; rssAfterBytes: number;
};
type MeasurementSnapshot = {
  elapsedMs: number;
  samplingIntervalMs: number;
  cpuUserMicros: number;
  cpuSystemMicros: number;
  phases: PhaseMetrics[];
  peakRssBytes: number;
  processTree: { status: string; peakRssBytes: number | null };
  environment: ReturnType<typeof hostSnapshot>;
  counters: Record<string, number>;
};
interface TestingMeasurement {
  measure<T>(phase: string, operation: () => T | Promise<T>, metadata?: Record<string, unknown>): Promise<T>;
  progress(event: ProgressEvent): void;
  snapshot(): MeasurementSnapshot;
  finish(): Promise<MeasurementSnapshot>;
  dispose(): void;
  record(name: string, value: number): void;
}

const SAMPLE_INTERVAL_MS = 1000;
const linux = process.platform === "linux";
const VM_COUNTERS = ["pswpin", "pswpout", "pgmajfault"];

async function processRssBytes(pid: number) {
  const status = await readFile(`/proc/${pid}/status`, "utf8");
  if (Number(status.match(/^Pid:\s+(\d+)$/m)?.[1]) !== pid) return null;
  const residentKiB = Number(status.match(/^VmRSS:\s+(\d+)\s+kB$/m)?.[1]);
  return Number.isFinite(residentKiB) && residentKiB >= 0 ? residentKiB * 1024 : null;
}

async function readProcessTreeRssBytes(rootPid: number) {
  if (!linux) return null;
  let totalBytes = 0;
  const pending = [rootPid];
  const visited = new Set();
  while (pending.length) {
    const pid = pending.pop()!;
    if (visited.has(pid)) continue;
    visited.add(pid);
    try {
      const [rssBytes, threads] = await Promise.all([
        processRssBytes(pid),
        readdir(`/proc/${pid}/task`),
      ]);
      if (rssBytes === null) return null;
      const children = await Promise.all(threads.map((tid) => readFile(`/proc/${pid}/task/${tid}/children`, "utf8")));
      totalBytes += rssBytes;
      // Linux records children on the thread that spawned them. Worker threads and
      // runner descendants can launch processes outside the process leader's list.
      const childPids = [...new Set(children.flatMap((text) => text.trim().split(/\s+/).filter(Boolean).map(Number)))];
      if (childPids.some((childPid) => !Number.isInteger(childPid) || childPid <= 0)) return null;
      pending.push(...childPids);
    } catch {
      // A child that exits between discovery and reading makes this sample incomplete.
      return null;
    }
  }
  return totalBytes;
}

function parseKeyValues(text: string) {
  return Object.fromEntries(text.trim().split("\n").filter(Boolean).map((line) => {
    const [name, value] = line.trim().split(/\s+/, 2);
    return [name.replace(/:$/, ""), Number(value)] as const;
  }).filter(([, value]) => Number.isFinite(value)));
}

function parsePsi(text: string) {
  const result: Record<string, Record<string, number>> = {};
  for (const line of text.trim().split("\n").filter(Boolean)) {
    const [kind, ...entries] = line.trim().split(/\s+/);
    result[kind] = Object.fromEntries(entries.map((entry) => {
      const [key, rawValue] = entry.split("=", 2);
      const value = Number(rawValue);
      return [key, value] as const;
    }).filter(([, value]) => Number.isFinite(value)));
  }
  return result;
}

async function readHostMetrics() {
  if (!linux) return null;
  const sources = await Promise.all([
    readFile("/proc/meminfo", "utf8").catch(() => null),
    readFile("/proc/vmstat", "utf8").catch(() => null),
    readFile("/proc/pressure/memory", "utf8").catch(() => null),
    readFile("/proc/pressure/io", "utf8").catch(() => null),
  ]);
  const meminfo = sources[0] ? parseKeyValues(sources[0]) : null;
  const vmstat = sources[1] ? parseKeyValues(sources[1]) : null;
  return {
    memoryAvailableBytes: Number.isFinite(meminfo?.MemAvailable) ? meminfo!.MemAvailable * 1024 : null,
    vmstat: vmstat ? Object.fromEntries(VM_COUNTERS.map((name) => [name, vmstat[name] ?? null])) : null,
    psi: {
      memory: sources[2] ? parsePsi(sources[2]) : null,
      io: sources[3] ? parsePsi(sources[3]) : null,
    },
    availability: {
      meminfo: Boolean(Number.isFinite(meminfo?.MemAvailable)),
      vmstat: Boolean(vmstat && VM_COUNTERS.every((name) => Number.isFinite(vmstat[name]))),
      memoryPsi: sources[2] !== null,
      ioPsi: sources[3] !== null,
    },
  };
}

function counterDeltas(initial?: Counters | null, final?: Counters | null) {
  if (!initial || !final) return null;
  return Object.fromEntries(VM_COUNTERS.map((name) => [name,
    Number.isFinite(initial[name]) && Number.isFinite(final[name]) ? final[name]! - initial[name]! : null]));
}

/** Host-wide context. These counters cannot be attributed to this process or test. */
function hostSnapshot(initial: Host, final: Host, minimumAvailableBytes: number | null, sampleCount: number) {
  if (!linux) return { scope: "host", status: "unsupported", sampleCount: 0 };
  if (sampleCount === 0) return { scope: "host", status: "pending", sampleCount: 0 };
  const available: Partial<NonNullable<Host>["availability"]> = final?.availability ?? {};
  const complete = available.meminfo && available.vmstat;
  const anyAvailable = Object.values(available).some(Boolean);
  return {
    scope: "host",
    status: complete ? "available" : anyAvailable ? "partial" : "unavailable",
    sampleCount,
    availability: { ...available },
    memory: {
      initialAvailableBytes: initial?.memoryAvailableBytes ?? null,
      finalAvailableBytes: final?.memoryAvailableBytes ?? null,
      minimumAvailableBytes,
    },
    vmstat: {
      initial: initial?.vmstat ? { ...initial.vmstat } : null,
      final: final?.vmstat ? { ...final.vmstat } : null,
      deltas: counterDeltas(initial?.vmstat, final?.vmstat),
    },
    psi: {
      initial: initial?.psi ? structuredClone(initial.psi) : null,
      final: final?.psi ? structuredClone(final.psi) : null,
    },
  };
}

/** Collect wall, process CPU and RSS measurements for one test operation. */
export function createTestingMeasurement({ onProgress }: { onProgress?: (event: ProgressEvent) => void } = {}): TestingMeasurement {
  const startedAt = performance.now();
  const cpuStarted = process.cpuUsage();
  const phases: PhaseMetrics[] = [];
  const counters: Record<string, number> = {};
  let peakRssBytes = process.memoryUsage().rss;
  let processTreeStatus = linux ? "pending" : "unsupported";
  let processTreePeakRssBytes: number | null = null;
  let hostInitial: Host = null;
  let hostFinal: Host = null;
  let hostMinimumAvailableBytes: number | null = null;
  let hostSampleCount = 0;
  let disposed = false;
  let sampling = false;

  const sample = async () => {
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
    if (!linux || disposed || sampling) return;
    sampling = true;
    try {
      const [totalRssBytes, hostMetrics] = await Promise.all([
        readProcessTreeRssBytes(process.pid), readHostMetrics(),
      ]);
      if (totalRssBytes === null) {
        processTreeStatus = "unavailable";
        processTreePeakRssBytes = null;
      } else if (processTreeStatus === "pending" || processTreeStatus === "available") {
        processTreeStatus = "available";
        processTreePeakRssBytes = Math.max(processTreePeakRssBytes ?? 0, totalRssBytes);
      }
      if (hostMetrics) {
        hostInitial ??= structuredClone(hostMetrics);
        hostFinal = hostMetrics;
        hostSampleCount += 1;
        if (hostMetrics.memoryAvailableBytes !== null) {
          hostMinimumAvailableBytes = Math.min(hostMinimumAvailableBytes ?? Infinity, hostMetrics.memoryAvailableBytes);
        }
      }
    } finally {
      sampling = false;
    }
  };
  let pendingSample: Promise<void> | undefined;
  const startSample = () => {
    if (!sampling) pendingSample = sample();
    return pendingSample;
  };
  const timer = setInterval(() => { void startSample(); }, SAMPLE_INTERVAL_MS);
  timer.unref?.();
  void startSample();

  const progress = (event: ProgressEvent) => {
    if (typeof onProgress !== "function") return;
    try { onProgress(event); } catch { /* Progress reporting must not interrupt test execution. */ }
  };
  progress({ phase: "measurement", status: "started" });

  const snapshot = () => {
    const elapsedMs = performance.now() - startedAt;
    const cpu = process.cpuUsage(cpuStarted);
    return {
      elapsedMs,
      samplingIntervalMs: SAMPLE_INTERVAL_MS,
      cpuUserMicros: cpu.user,
      cpuSystemMicros: cpu.system,
      phases: phases.map((phase) => ({ ...phase })),
      peakRssBytes,
      processTree: { status: processTreeStatus, peakRssBytes: processTreePeakRssBytes },
      environment: hostSnapshot(hostInitial, hostFinal, hostMinimumAvailableBytes, hostSampleCount),
      counters: { ...counters },
    };
  };

  const measure = async <T>(phase: string, asyncFn: () => T | Promise<T>, metadata: Record<string, unknown> = {}) => {
    const start = performance.now();
    const cpuBefore = process.cpuUsage();
    const rssBeforeBytes = process.memoryUsage().rss;
    peakRssBytes = Math.max(peakRssBytes, rssBeforeBytes);
    progress({ ...metadata, phase, status: "started" });
    try {
      return await asyncFn();
    } finally {
      const cpu = process.cpuUsage(cpuBefore);
      const rssAfterBytes = process.memoryUsage().rss;
      peakRssBytes = Math.max(peakRssBytes, rssAfterBytes);
      const durationMs = performance.now() - start;
      phases.push({ phase, ...metadata, durationMs, cpuUserMicros: cpu.user,
        cpuSystemMicros: cpu.system, rssBeforeBytes, rssAfterBytes });
      progress({ ...metadata, phase, status: "completed", durationMs });
    }
  };

  const record = (name: string, value: number) => { counters[name] = value; };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
  };

  const finish = async () => {
    clearInterval(timer);
    await pendingSample;
    await startSample();
    return snapshot();
  };
  return { measure, progress, snapshot, finish, dispose, record };
}
