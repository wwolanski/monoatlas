/*
 * @scenario-id monoatlas-cli-run-process
 * @targets package:cli
 * @scenario Negotiate CLI progress independently of command output.
 * @flow Spawn the executable with a fourth IPC stream and send START after HELLO.
 * @expect One command runs and preflight failure has no synthetic analysis events.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const bin = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));
const runId = "e6888471-5613-4f3d-af03-d986ca511da0";

async function invoke(args: string[], version = 1, cancel = false) {
  const home = mkdtempSync(join(tmpdir(), "monoatlas-ipc-"));
  const cwd = join(home, "repo");
  try {
    mkdirSync(cwd);
    if (cancel) {
      mkdirSync(join(cwd, ".monoatlas"));
      writeFileSync(join(cwd, ".monoatlas/config.yaml"), "not-valid: true");
    }
    const child = spawn(process.execPath, [bin, ...args], {
      cwd, stdio: ["ignore", "pipe", "pipe", "ipc"], timeout: 5000,
      env: { ...process.env, MONOATLAS_SUPERVISED: "1", MONOATLAS_RUN_TRACE: "1", XDG_STATE_HOME: home },
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    const frames: unknown[] = [];
    let attached = false;
    child.on("message", (frame) => {
      if (typeof frame === "object" && frame !== null && "apiVersion" in frame && frame.apiVersion === "monoatlas.supervisor/v1" &&
          "type" in frame && frame.type === "ATTACH") {
        attached = frames.length === 0;
        return;
      }
      frames.push(frame);
      if (cancel && frames.length === 2) {
        child.send({ apiVersion: "monoatlas.run-ipc/v1", type: "CANCEL", runId, reason: "user" });
      }
      if (frames.length === 1) {
        const start = { apiVersion: "monoatlas.run-ipc/v1", type: "START", version, runId, budgetMs: 4000 };
        child.send(start);
        if (version === 1) child.send(start);
      }
    });
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    expect(attached).toBe(true);
    expect(existsSync(join(home, "monoatlas", "run-traces"))).toBe(false);
    return { frames, code, stdout, stderr };
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
}

describe("CLI IPC", () => {
  it("writes a closed trace only for opt-in standalone analysis", () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "monoatlas-state-")));
    const cwd = join(home, "repo");
    try {
      mkdirSync(join(cwd, ".monoatlas"), { recursive: true });
      writeFileSync(join(cwd, ".monoatlas/config.yaml"), "not-valid: CLI_CANARY");
      const command = spawnSync(process.execPath, [bin, "repo", "--format", "json"], {
        cwd, encoding: "utf8", timeout: 5000,
        env: { ...process.env, MONOATLAS_SUPERVISED: undefined, MONOATLAS_RUN_TRACE: "1", XDG_STATE_HOME: home },
      });
      expect(command.status, command.stderr).toBe(1);
      expect(JSON.parse(command.stdout)).toMatchObject({ command: "repo", ok: false });
      const folder = join(home, "monoatlas", "run-traces");
      const files = readdirSync(folder);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/\.jsonl$/);
      const text = readFileSync(join(folder, files[0]), "utf8");
      expect(text).not.toContain("CLI_CANARY");
      expect(text).not.toContain(cwd);
      const rows = text.trim().split("\n").map((line): unknown => JSON.parse(line));
      expect(rows[0]).toMatchObject({ type: "RUN_OPENED", seq: 1 });
      expect(rows.at(-2)).toMatchObject({ type: "RUN_TERMINATED", outcome: "failed" });
      expect(rows.at(-1)).toMatchObject({ kind: "committed", outcome: "failed" });
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });

  it("executes once and preserves structured output when preflight fails", async () => {
    const { code, frames, stdout, stderr } = await invoke(["check", "--format", "json"]);
    expect(code, stderr).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ apiVersion: "monoatlas.analysis/v2", command: "check", ok: false });
    expect(frames).toMatchObject([
      { type: "HELLO", versions: [1] }, { type: "READY", runId, eligible: true },
      { type: "FINAL", runId, final: { kind: "not-started", seq: 0, reason: "PREFLIGHT_FAILED" } },
    ]);
  });

  it("forwards a pending cancellation before analysis dispatch and reports its outcome", async () => {
    const { code, frames, stdout, stderr } = await invoke(["repo", "--format", "json"], 1, true);
    expect(code, stderr).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ command: "repo", ok: false });
    expect(frames).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "CANCEL_ACK", accepted: true, reason: "CANCELLED" }),
      expect.objectContaining({ type: "EVENT", event: expect.objectContaining({ type: "CANCEL_ACCEPTED" }) }),
      expect.objectContaining({ type: "FINAL", final: expect.objectContaining({ outcome: "cancelled" }) }),
    ]));
  });

  it("does not negotiate progress for parser errors", async () => {
    const { code, frames, stderr } = await invoke(["not-a-command"]);
    expect(code).toBe(1);
    expect(stderr).toContain("Unknown MonoAtlas command");
    expect(frames).toMatchObject([{ type: "HELLO" }, { type: "READY", eligible: false }]);
  });

  it("falls back to output after an incompatible protocol version", async () => {
    const { code, frames, stdout } = await invoke(["--help"], 2);
    expect(code).toBe(0);
    expect(stdout.match(/MonoAtlas — repository structure/g)).toHaveLength(1);
    expect(frames).toMatchObject([{ type: "HELLO" }]);
  });
});
