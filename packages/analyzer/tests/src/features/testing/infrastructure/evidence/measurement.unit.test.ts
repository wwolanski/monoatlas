/**
 * @scenario-id testing-operation-measurements
 * @targets package:analyzer#responsibility:src/features/testing/infrastructure/evidence
 * @scenario Test operation measurements preserve outcomes and distinguish observed resource usage from unavailable samples.
 * @flow Execute a measured phase → collect CPU and RSS with host context → finalize and inspect the snapshot.
 * @expect Timing never changes the operation result and reported host memory comes from completed observations.
 */
import { once } from "node:events";
import { Worker } from "node:worker_threads";

import { describe, expect, it, vi } from "vitest";

import { createTestingMeasurement } from "#src/features/testing/infrastructure/evidence/measurement.js";

describe("testing measurement", () => {
  it("records phase wall time, CPU and RSS while preserving the operation result", async () => {
    const onProgress = vi.fn();
    const measurement = createTestingMeasurement({ onProgress });
    try {
      const result = await measurement.measure("prepare", () => Promise.resolve("ready"), { suiteId: "unit" });
      const snapshot = measurement.snapshot();

      expect(result).toBe("ready");
      expect(snapshot.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(snapshot.cpuUserMicros).toBeGreaterThanOrEqual(0);
      expect(snapshot.cpuSystemMicros).toBeGreaterThanOrEqual(0);
      expect(snapshot.peakRssBytes).toBeGreaterThan(0);
      expect(snapshot.phases).toHaveLength(1);
      expect(snapshot.phases[0]).toMatchObject({
        phase: "prepare", suiteId: "unit", durationMs: expect.any(Number),
        cpuUserMicros: expect.any(Number), cpuSystemMicros: expect.any(Number),
        rssBeforeBytes: expect.any(Number), rssAfterBytes: expect.any(Number),
      });
      expect(onProgress).toHaveBeenCalledWith({ phase: "measurement", status: "started" });
      expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ phase: "prepare", status: "started", suiteId: "unit" }));
      expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ phase: "prepare", status: "completed", suiteId: "unit" }));
    } finally {
      measurement.dispose();
    }
  });

  it("records failed phases, forwards progress events and supports named counters", async () => {
    const onProgress = vi.fn();
    const measurement = createTestingMeasurement({ onProgress });
    try {
      measurement.progress({ phase: "runner", suiteId: "integration", status: "started" });
      measurement.record("attempts", 3);
      await expect(measurement.measure("runner", () => Promise.reject(new Error("failed"))))
        .rejects.toThrow("failed");

      const snapshot = measurement.snapshot();
      expect(snapshot.phases).toHaveLength(1);
      expect(snapshot.phases[0].phase).toBe("runner");
      expect(snapshot.counters).toEqual({ attempts: 3 });
      expect(onProgress).toHaveBeenCalledWith({ phase: "runner", suiteId: "integration", status: "started" });
    } finally {
      measurement.dispose();
    }
  });

  it("reports worker-spawned descendants according to process-tree sampling support", async () => {
    const childSource = `globalThis.allocation = Buffer.alloc(64 * 1024 * 1024, 1);
      console.log("ready"); setInterval(() => {}, 1000);`;
    const workerSource = `import { parentPort, workerData } from "node:worker_threads";
      import { spawn } from "node:child_process";
      const child = spawn(process.execPath, ["-e", workerData], { stdio: ["ignore", "pipe", "ignore"] });
      child.stdout.once("data", () => parentPort.postMessage("ready"));
      child.once("error", (error) => { throw error; });
      parentPort.once("message", () => {
        child.once("close", () => parentPort.postMessage("stopped"));
        child.kill();
      });`;
    const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(workerSource)}`), { workerData: childSource });
    let measurement;
    let ready = false;
    try {
      await once(worker, "message");
      ready = true;
      measurement = createTestingMeasurement();
      const snapshot = await measurement.finish();
      const number: unknown = expect.any(Number);
      const expectedTree = process.platform === "linux"
        ? { status: "available", peakRssBytes: number } : { status: "unsupported", peakRssBytes: null };
      expect(snapshot.processTree).toEqual(expectedTree);
      expect(snapshot.processTree.peakRssBytes === null ||
        snapshot.processTree.peakRssBytes > process.memoryUsage().rss + 32 * 1024 * 1024).toBe(true);
    } finally {
      measurement?.dispose();
      if (ready) {
        const stopped = once(worker, "message");
        worker.postMessage("stop");
        await stopped;
      }
      await worker.terminate();
    }
  });

  it("reports tree RSS and host context only when sampling can support those claims", async () => {
    const measurement = createTestingMeasurement();
    try {
      const { processTree, environment } = await measurement.finish();
      expect(["available", "unavailable", "unsupported"]).toContain(processTree.status);
      expect(processTree.peakRssBytes === null).toBe(processTree.status !== "available");
      expect(processTree.peakRssBytes === null || Number.isFinite(processTree.peakRssBytes) && processTree.peakRssBytes >= 0).toBe(true);
      expect(environment.scope).toBe("host");
      expect(["available", "partial", "unavailable", "unsupported"]).toContain(environment.status);
    } finally {
      measurement.dispose();
    }
  });

  it("reports completed host samples according to platform support and counter availability", async () => {
    const measurement = createTestingMeasurement();
    try {
      const { environment } = await measurement.finish();
      const number: unknown = expect.any(Number);
      const supported = process.platform === "linux";
      const statuses = supported ? ["available", "partial", "unavailable"] : ["unsupported"];
      const expectedMemory = supported
        ? { initialAvailableBytes: number, finalAvailableBytes: number, minimumAvailableBytes: number } : undefined;
      expect(statuses).toContain(environment.status);
      expect(environment.availability?.meminfo).toBe(supported ? true : undefined);
      expect(environment.memory).toEqual(expectedMemory);
      expect(!supported || (environment.memory?.minimumAvailableBytes ?? 0) > 0).toBe(true);
      const counters = ["pswpin", "pswpout", "pgmajfault"];
      const vmstat = environment.vmstat ?? { initial: null, final: null, deltas: null };
      const presentCounters = Object.keys(vmstat.deltas ?? {}).sort();
      const expectedCounters = vmstat.deltas === null ? [] : [...counters].sort();
      expect(presentCounters).toEqual(expectedCounters);
      expect(Object.values(vmstat.deltas ?? {}).every((value) => value === null || Number.isFinite(value))).toBe(true);
      expect(vmstat.deltas === null).toBe(vmstat.initial === null || vmstat.final === null);
      expect(environment.psi === undefined).toBe(!supported);
      expect(Object.keys(environment.psi ?? {}).sort()).toEqual(supported ? ["final", "initial"] : []);
      expect(environment.sampleCount === 0).toBe(!supported);
    } finally {
      measurement.dispose();
    }
  });
});
