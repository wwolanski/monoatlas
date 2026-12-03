/*
 * @scenario-id server-workspace-local-cli
 * @targets application:server
 * @scenario serves a loopback workspace and runs canonical CLI arguments in its selected repository root
 * @flow HTTP request → local RepoAtlas workspace runner → captured command result.
 * @expect browser requests stay origin-bound and CLI output, status and cancellation remain available
 */

import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "vitest";

import { createWorkspaceServer } from "../../src/app/assembly/workspace.ts";

type WorkspaceServerHandle = Awaited<ReturnType<typeof createWorkspaceServer>>;

const temporaryDirectories: string[] = [];
const handles: WorkspaceServerHandle[] = [];

interface RunStatusSnapshot {
  state: string;
  stdout: string;
  outputTruncated: { stdout: boolean };
  cancellationReason?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRunStatus(value: unknown): RunStatusSnapshot {
  if (!isRecord(value) || typeof value.state !== "string" || typeof value.stdout !== "string"
    || !isRecord(value.outputTruncated) || typeof value.outputTruncated.stdout !== "boolean"
    || (value.cancellationReason !== undefined && typeof value.cancellationReason !== "string")) {
    throw new Error("The workspace server returned an invalid run status.");
  }
  return {
    state: value.state,
    stdout: value.stdout,
    outputTruncated: { stdout: value.outputTruncated.stdout },
    ...(typeof value.cancellationReason === "string" ? { cancellationReason: value.cancellationReason } : {}),
  };
}

async function readStatus(response: Response): Promise<RunStatusSnapshot> {
  return parseRunStatus(await response.json());
}

async function submittedRunId(response: Response): Promise<string> {
  const value: unknown = await response.json();
  if (!isRecord(value) || typeof value.id !== "string") throw new Error("The workspace server returned an invalid run ID.");
  return value.id;
}

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "repoatlas-server-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

async function startServer(maxOutputFileBytes?: number): Promise<{ handle: WorkspaceServerHandle; origin: string; token: string; root: string }> {
  const root = await temporaryDirectory();
  const staticRoot = join(root, "static");
  await mkdir(staticRoot);
  await writeFile(join(staticRoot, "operations.html"), "<h1>Workspace</h1>");
  await writeFile(join(staticRoot, "index.html"), "<h1>Rules</h1>");
  await writeFile(join(root, "outside.txt"), "outside the static root");
  const cliPath = join(root, "cli.js");
  await writeFile(cliPath, `
    import { appendFileSync, existsSync, unlinkSync } from "node:fs";
    const [mode, logFile, label] = process.argv.slice(2);
    if (mode === "record") {
      appendFileSync(logFile, label + "\\n");
      process.stdout.write(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
    } else if (mode === "sleep") {
      process.stdout.write("started\\n");
      process.on("SIGTERM", () => { process.stdout.write("cancelled\\n"); process.exit(0); });
      setInterval(() => {}, 1000);
    } else if (mode === "paused-output") {
      const [changeMarker, finishMarker] = process.argv.slice(3);
      process.stdout.write("p".repeat(256 * 1024));
      const timer = setInterval(() => {
        if (existsSync(changeMarker)) {
          unlinkSync(changeMarker);
          process.stdout.write("changed output\\n");
        }
        if (existsSync(finishMarker)) {
          unlinkSync(finishMarker);
          process.stdout.write("finished output\\n");
          clearInterval(timer);
          process.exit(0);
        }
      }, 10);
    } else if (mode === "tree") {
      const { spawn } = await import("node:child_process");
      const marker = process.argv[3];
      spawn(process.execPath, ["-e", "setTimeout(() => require('node:fs').writeFileSync(process.argv[1], 'survived'), 400); setInterval(() => {}, 1000)", marker], { stdio: "ignore" });
      process.stdout.write("tree-started\\n");
      setInterval(() => {}, 1000);
    } else if (mode === "large") {
      process.stdout.write("x".repeat(2 * 1024 * 1024));
    } else if (mode === "fail") {
      process.stdout.write("reported result\\n");
      process.stderr.write("details\\n");
      process.exitCode = 7;
    } else {
      process.stdout.write(JSON.stringify(process.argv.slice(2)));
    }
  `);
  const handle = await createWorkspaceServer({
    repositoryRoot: root,
    staticRoot,
    cliPath,
    port: 0,
    runTimeoutMs: 2000,
    outputDirectory: join(root, "server-output"),
    ...(maxOutputFileBytes ? { maxOutputFileBytes } : {}),
  });
  handles.push(handle);
  const origin = `http://127.0.0.1:${handle.address().port}`;
  return { handle, origin, token: handle.token, root };
}

function apiHeaders(origin: string, token: string): Record<string, string> {
  return { origin, "x-repoatlas-token": token };
}

async function readRun(origin: string, token: string, id: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${origin}/api/runs/${id}`, { headers: apiHeaders(origin, token) });
  assert.equal(response.status, 200);
  return response.json() as Promise<Record<string, unknown>>;
}

async function waitForRun(origin: string, token: string, id: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const run = await readRun(origin, token, id);
    if (run.state === "completed" || run.state === "cancelled") return run;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  assert.fail(`Run ${id} did not finish in time.`);
}

async function waitForOutput(origin: string, token: string, id: string, stream: "stdout" | "stderr", text: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const run = await readRun(origin, token, id);
    if (String(run[stream]).includes(text)) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  assert.fail(`Run ${id} did not write the expected ${stream} output.`);
}

async function requestWithHost(url: string, host: string, origin?: string): Promise<number> {
  const parsed = new URL(url);
  return new Promise((resolvePromise, rejectPromise) => {
    const request = httpRequest({
      host: parsed.hostname,
      port: Number(parsed.port),
      path: parsed.pathname,
      headers: { host, ...(origin ? { origin } : {}) },
    }, (response) => {
      response.resume();
      response.once("end", () => resolvePromise(response.statusCode ?? 0));
    });
    request.once("error", rejectPromise);
    request.end();
  });
}

afterEach(async () => {
  await Promise.all(handles.splice(0).map((handle) => handle.close()));
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

test("serves the operations workspace and bootstraps same-origin browser requests without Origin", async () => {
  const { origin, token, root } = await startServer();
  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  assert.equal(page.url, origin + "/operations");
  assert.match(await page.text(), /Workspace/);
  assert.equal(page.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"), true);

  const legacy = await fetch(`${origin}/index.html?rule=API-001`, { method: "HEAD", redirect: "manual" });
  assert.equal(legacy.status, 308);
  assert.equal(legacy.headers.get("location"), "/rules?rule=API-001");
  const rules = await fetch(`${origin}/rules?rule=API-001`);
  assert.match(await rules.text(), /Rules/);
  assert.equal((await fetch(`${origin}/missing-route`)).status, 404);

  const workspace = await fetch(`${origin}/api/workspace`, { headers: { "sec-fetch-site": "same-origin" } });
  assert.equal(workspace.status, 200);
  assert.deepEqual(await workspace.json(), {
    root,
    label: root.split("/").at(-1),
    token,
  });
});

test("executes exact CLI arguments from the fixed repository root and streams complete output", async () => {
  const { origin, token, root } = await startServer();
  const marker = join(root, "argv.json");
  const response = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["record", marker, "exact args", "--format", "text"] }),
  });
  assert.equal(response.status, 202);
  const submitted = await response.json() as { id: string };
  const completed = await waitForRun(origin, token, submitted.id);
  assert.equal(completed.exitCode, 0);
  assert.deepEqual(JSON.parse(String(completed.stdout)), {
    args: ["record", marker, "exact args", "--format", "text"],
    cwd: root,
  });
  const downloaded = await fetch(`${origin}/api/runs/${submitted.id}/output?stream=stdout`, {
    headers: apiHeaders(origin, token),
  });
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get("content-disposition")?.includes(`${submitted.id}-stdout.txt`), true);
  assert.equal(downloaded.headers.get("x-repoatlas-output-truncated"), "false");
  assert.equal(downloaded.headers.get("x-repoatlas-output-bytes"), String(Buffer.byteLength(String(completed.stdout))));
  assert.equal(await downloaded.text(), completed.stdout);
  assert.equal(await readFile(marker, "utf8"), "exact args\n");
});

test("serializes CLI runs and reports nonzero exit results with both output streams", async () => {
  const { origin, token, root } = await startServer();
  const logFile = join(root, "sequence.txt");
  const submit = async (label: string) => {
    const response = await fetch(`${origin}/api/runs`, {
      method: "POST",
      headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
      body: JSON.stringify({ args: ["record", logFile, label] }),
    });
    return response.json() as Promise<{ id: string }>;
  };
  const first = await submit("first");
  const second = await submit("second");
  assert.equal((await readRun(origin, token, second.id)).state, "queued");
  await waitForRun(origin, token, first.id);
  await waitForRun(origin, token, second.id);
  assert.equal(await readFile(logFile, "utf8"), "first\nsecond\n");

  const failedResponse = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["fail"] }),
  });
  const failedSubmission = await failedResponse.json() as { id: string };
  const failed = await waitForRun(origin, token, failedSubmission.id);
  assert.equal(failed.state, "completed");
  assert.equal(failed.exitCode, 7);
  assert.equal(failed.stdout, "reported result\n");
  assert.equal(failed.stderr, "details\n");
  const stderrDownload = await fetch(`${origin}/api/runs/${String(failed.id)}/output?stream=stderr`, {
    headers: apiHeaders(origin, token),
  });
  assert.equal(stderrDownload.headers.get("content-disposition")?.includes(`${String(failed.id)}-stderr.txt`), true);
  assert.equal(await stderrDownload.text(), "details\n");
});

test("conditional status polling skips unchanged output and returns changed and completed snapshots", async () => {
  const { origin, token, root } = await startServer();
  const changeMarker = join(root, "change-output");
  const finishMarker = join(root, "finish-output");
  const started = await submittedRunId(await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["paused-output", changeMarker, finishMarker] }),
  }));

  await waitForOutput(origin, token, started, "stdout", "p".repeat(64));
  const first: Response = await fetch(`${origin}/api/runs/${started}`, { headers: apiHeaders(origin, token) });
  assert.equal(first.status, 200);
  const firstEtagValue = first.headers.get("etag");
  if (firstEtagValue === null) throw new Error("The initial run status did not include an ETag.");
  const firstEtag = firstEtagValue;
  const firstBody = await first.text();
  const firstBytes = Buffer.byteLength(firstBody);
  const firstJson: unknown = JSON.parse(firstBody);
  const firstRun = parseRunStatus(firstJson);
  assert.equal(firstRun.outputTruncated.stdout, true);

  let unchangedBytes = 0;
  for (let poll = 0; poll < 5; poll += 1) {
    const unchangedResponse: Response = await fetch(`${origin}/api/runs/${started}`, {
      headers: { ...apiHeaders(origin, token), "if-none-match": firstEtag },
    });
    assert.equal(unchangedResponse.status, 304);
    assert.equal(unchangedResponse.headers.get("cache-control"), "no-store");
    unchangedBytes += Buffer.byteLength(await unchangedResponse.text());
  }
  const baselineBytes = firstBytes * 5;
  assert.equal(unchangedBytes, 0);
  assert.ok(baselineBytes > 0);
  assert.equal(baselineBytes - unchangedBytes, baselineBytes);
  assert.ok(firstBytes > 128 * 1024, `Expected a large status snapshot, got ${firstBytes} bytes.`);

  await writeFile(changeMarker, "change");
  await waitForOutput(origin, token, started, "stdout", "changed output");
  const changed = await fetch(`${origin}/api/runs/${started}`, {
    headers: { ...apiHeaders(origin, token), "if-none-match": firstEtag },
  });
  assert.equal(changed.status, 200);
  const changedEtagValue = changed.headers.get("etag");
  if (changedEtagValue === null) throw new Error("The changed run status did not include an ETag.");
  const changedEtag = changedEtagValue;
  assert.notEqual(changedEtag, firstEtag);
  const changedRun = await readStatus(changed);
  assert.match(changedRun.stdout, /changed output/);
  assert.equal(changedRun.outputTruncated.stdout, true);

  await writeFile(finishMarker, "finish");
  const completedRun = await waitForRun(origin, token, started);
  assert.equal(completedRun.state, "completed");
  const completed = await fetch(`${origin}/api/runs/${started}`, {
    headers: { ...apiHeaders(origin, token), "if-none-match": changedEtag },
  });
  assert.equal(completed.status, 200);
  assert.notEqual(completed.headers.get("etag"), changedEtag);
  assert.equal((await readStatus(completed)).state, "completed");
});

test("conditional status polling reports cancellation after an earlier snapshot", async () => {
  const { origin, token } = await startServer();
  const response = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["sleep"] }),
  });
  const id = await submittedRunId(response);
  await waitForOutput(origin, token, id, "stdout", "started");
  const initial = await fetch(`${origin}/api/runs/${id}`, { headers: apiHeaders(origin, token) });
  const etagValue = initial.headers.get("etag");
  if (etagValue === null) throw new Error("The initial run status did not include an ETag.");
  const etag = etagValue;
  await initial.arrayBuffer();

  await fetch(`${origin}/api/runs/${id}`, { method: "DELETE", headers: apiHeaders(origin, token) });
  await waitForRun(origin, token, id);
  const afterCancel = await fetch(`${origin}/api/runs/${id}`, {
    headers: { ...apiHeaders(origin, token), "if-none-match": etag },
  });
  assert.equal(afterCancel.status, 200);
  assert.notEqual(afterCancel.headers.get("etag"), etag);
  const run = await readStatus(afterCancel);
  assert.equal(run.state, "cancelled");
  assert.equal(run.cancellationReason, "Cancelled by user.");
});

test("cancels a running child process and rejects requests without origin and session token", async () => {
  const { origin, token } = await startServer();
  const denied = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ args: ["sleep"] }),
  });
  assert.equal(denied.status, 403);

  const submittedResponse = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["sleep"] }),
  });
  const submitted = await submittedResponse.json() as { id: string };
  await waitForOutput(origin, token, submitted.id, "stdout", "started");
  const cancelledResponse = await fetch(`${origin}/api/runs/${submitted.id}`, {
    method: "DELETE",
    headers: apiHeaders(origin, token),
  });
  assert.equal(cancelledResponse.status, 202);
  const cancelled = await waitForRun(origin, token, submitted.id);
  assert.equal(cancelled.state, "cancelled");
  assert.match(String(cancelled.stdout), /started/);
});

test("binds authentication to the exact loopback origin and bounds downloaded output", async () => {
  const maxOutputFileBytes = 1024 * 1024;
  const { origin, token, handle } = await startServer(maxOutputFileBytes);
  const wrongHost = await requestWithHost(origin, `localhost:${handle.address().port}`);
  assert.equal(wrongHost, 403);
  const foreignBootstrap = await fetch(`${origin}/api/workspace`, {
    headers: { origin: `http://localhost:${handle.address().port}` },
  });
  assert.equal(foreignBootstrap.status, 403);
  const foreignPost = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(`http://localhost:${handle.address().port}`, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["large"] }),
  });
  assert.equal(foreignPost.status, 403);

  const response = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["large"] }),
  });
  const submitted = await response.json() as { id: string };
  const run = await waitForRun(origin, token, submitted.id);
  const downloads = run.outputDownloads as { stdout: { bytes: number; complete: boolean } };
  assert.equal(downloads.stdout.complete, false);
  assert.equal(downloads.stdout.bytes, maxOutputFileBytes);
  assert.ok((run.outputBytes as { stdout: number }).stdout > downloads.stdout.bytes);
  assert.equal(run.outputLimitBytes, maxOutputFileBytes);
  const download = await fetch(`${origin}/api/runs/${submitted.id}/output?stream=stdout`, {
    headers: apiHeaders(origin, token),
  });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("x-repoatlas-output-truncated"), "true");
  assert.equal(Number(download.headers.get("content-length")), maxOutputFileBytes);
});

test("cancels descendants of the CLI process", async () => {
  const { origin, token, root } = await startServer();
  const marker = join(root, "orphan-survived.txt");
  const submittedResponse = await fetch(`${origin}/api/runs`, {
    method: "POST",
    headers: { ...apiHeaders(origin, token), "content-type": "application/json" },
    body: JSON.stringify({ args: ["tree", marker] }),
  });
  const submitted = await submittedResponse.json() as { id: string };
  await waitForOutput(origin, token, submitted.id, "stdout", "tree-started");
  await fetch(`${origin}/api/runs/${submitted.id}`, { method: "DELETE", headers: apiHeaders(origin, token) });
  const cancelled = await waitForRun(origin, token, submitted.id);
  assert.equal(cancelled.state, "cancelled");
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  await assert.rejects(readFile(marker, "utf8"));
});

test("does not serve paths outside the built asset directory, including symlinks", async () => {
  const { origin, root } = await startServer();
  const staticRoot = join(root, "static");
  await symlink(join(root, "outside.txt"), join(staticRoot, "secret.txt"));
  const traversal = await fetch(`${origin}/%2e%2e/outside.txt`);
  assert.equal(traversal.status, 404);
  const linked = await fetch(`${origin}/secret.txt`);
  assert.equal(linked.status, 404);
});

test("rejects an authority whose port does not match the bound listener", async () => {
  const { origin, handle } = await startServer();
  const status = await requestWithHost(origin, `127.0.0.1:${handle.address().port + 1}`);
  assert.equal(status, 403);
});
