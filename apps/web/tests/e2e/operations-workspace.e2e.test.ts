/*
 * @scenario-id explorer-workspace-local-cli
 * @targets application:web, application:server
 * @scenario runs repository commands through the built local workspace, including a reviewed mutation
 * @flow Built desktop workspace → same-origin local service → canonical MonoAtlas CLI → rendered result and downloaded output.
 * @expect read results persist across navigation and a confirmed mutation changes only its disposable repository
 */

import { createRepositorySeedProject, createServerSeedDesign, createServerSeedProject, type RepositoryDesign } from "@monoatlas/analyzer/architecture";
import { expect, test } from "./test-fixtures.ts";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { strFromU8, unzipSync } from "fflate";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";


const repositoryRoot = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const serverEntry = fileURLToPath(new URL("../../../server/src/app/bootstrap/start.ts", import.meta.url));
interface WorkspaceProcess {
  child: ChildProcess;
  origin: string;
}

async function startWorkspace(root = repositoryRoot): Promise<WorkspaceProcess> {
  const child = spawn(process.execPath, [serverEntry, "--root", root, "--port", "0"], {
    cwd: repositoryRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let errors = "";
  child.stderr.setEncoding("utf8");
  child.stdout.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => { errors += chunk; });

  try {
    const origin = await new Promise<string>((resolveOrigin, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Workspace server startup timed out. ${errors}`)), 15_000);
      child.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once("exit", (code, signal) => {
        clearTimeout(timeout);
        reject(new Error(`Workspace server exited before startup (${code ?? signal}). ${errors}`));
      });
      child.stdout.on("data", (chunk: string) => {
        output += chunk;
        const address = output.match(/at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
        if (address) {
          clearTimeout(timeout);
          resolveOrigin(address);
        }
      });
    });
    return { child, origin };
  } catch (error) {
    child.kill("SIGTERM");
    throw error;
  }
}

async function stopWorkspace(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolveExit) => {
    const forceStop = setTimeout(() => {
      child.kill("SIGKILL");
      resolveExit();
    }, 5000);
    child.once("exit", () => {
      clearTimeout(forceStop);
      resolveExit();
    });
    child.kill("SIGTERM");
  });
}

async function createFastifyRouteWorkspace(root: string): Promise<void> {
  const project = createServerSeedProject(createServerSeedDesign({ applicationId: "api", root: "server", units: [] }));
  for (const entry of project.entries) {
    const target = join(root, entry.path);
    if (entry.kind === "directory") await mkdir(target, { recursive: true });
    else {
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, entry.content ?? "");
    }
  }
  const assemblyPath = join(root, "server/src/app/assembly/index.ts");
  const assembly = await readFile(assemblyPath, "utf8");
  await writeFile(assemblyPath, assembly.replace('import healthPlugin from "../plugins/health.ts";',
    'import healthPlugin from "../plugins/health.ts";\nimport probePlugin from "../plugins/probe.ts";')
    .replace("  await app.register(healthPlugin);", "  await app.register(healthPlugin);\n  await app.register(probePlugin);"));
  await writeFile(join(root, "server/src/app/plugins/probe.ts"), `import type { FastifyInstance } from "fastify";
import type { JsonSchemaToTsProvider } from "@fastify/type-provider-json-schema-to-ts";

const response = { type: "object", properties: { ready: { type: "boolean" } }, required: ["ready"], additionalProperties: false } as const;

export default async function probePlugin(app: FastifyInstance): Promise<void> {
  const typedApp = app.withTypeProvider<JsonSchemaToTsProvider>();
  typedApp.get("/probe", { schema: { response: { 200: response } } }, async () => ({ ready: true as const }));
}
`);
  await symlink(join(repositoryRoot, "node_modules"), join(root, "server/node_modules"), process.platform === "win32" ? "junction" : "dir");
}

async function createIgnoredInspectionWorkspace(root: string): Promise<string> {
  const project = createServerSeedProject(createServerSeedDesign({ applicationId: "api", root: "server", units: [] }));
  for (const entry of project.entries) {
    const target = join(root, entry.path);
    if (entry.kind === "directory") await mkdir(target, { recursive: true });
    else {
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, entry.content ?? "");
    }
  }
  const target = "server/src/app/plugins/ignored-selection.ts";
  await writeFile(join(root, target), "export {};\n");
  await writeFile(join(root, ".gitignore"), `${target}\n`);
  execFileSync("git", ["init", "-q"], { cwd: root });
  return target;
}

test("runs a guided read-only command through the built local workspace", async ({ page }) => {
  test.setTimeout(60_000);
  const workspace = await startWorkspace();
  try {
    await page.goto(`${workspace.origin}/operations?command=rules&search=testing&format=json`);

    await expect(page.getByRole("main", { name: "Repository operations" })).toBeVisible();
    await expect(page.getByText("matlas rules", { exact: false }).first()).toBeVisible();

    const search = page.getByLabel("--search", { exact: true });
    await expect(search).toHaveValue("testing");
    const format = page.getByLabel("--format", { exact: true });
    await expect(format).toHaveValue("json");

    await search.fill("TEST-007");
    const commandPreview = page.getByText("npm exec --no -- matlas rules --search TEST-007 --format json", { exact: true });
    await expect(commandPreview).toBeVisible();
    await page.getByRole("button", { name: "Run operation", exact: true }).click();

    const output = page.getByRole("region", { name: "Operation result" });
    await expect(output).toContainText('"apiVersion":"monoatlas.rule-discovery/v3"', { timeout: 30_000 });
    await expect(output).toContainText('"id":"TEST-007"');
    await expect(output).toContainText("exit 0");

    const outputDownload = page.waitForEvent("download");
    await output.getByRole("button", { name: "Download full output", exact: true }).click();
    const downloaded = await outputDownload;
    expect(downloaded.suggestedFilename()).toMatch(/^monoatlas-rules-.*-stdout\.txt$/u);
    expect(await readFile(await downloaded.path(), "utf8")).toContain('"id":"TEST-007"');

    await page.getByRole("link", { name: "Structure", exact: true }).click();
    await expect(page).toHaveURL(/\/structure$/);
    await expect(page).toHaveTitle("MonoAtlas · Structure");
    await expect(page.getByRole("main", { name: "Repository explorer" })).toBeVisible();

    await page.getByRole("link", { name: "Operations", exact: true }).click();
    await expect(page).toHaveURL(/\/operations$/);
    await expect(page.getByRole("region", { name: "Operation result" })).toContainText('"id":"TEST-007"');
  } finally {
    await stopWorkspace(workspace.child);
  }
});

test("inspects a Fastify route, saves a review plan, and requires confirmation before apply", async ({ page }) => {
  test.setTimeout(120_000);
  const targetRoot = await mkdtemp(join(tmpdir(), "monoatlas-explorer-fastify-routes-"));
  await createFastifyRouteWorkspace(targetRoot);
  const readConfiguration = () => Promise.all([
    readFile(join(targetRoot, ".monoatlas/config.yaml")),
    readFile(join(targetRoot, ".monoatlas/config/applications.yaml")),
    readFile(join(targetRoot, ".monoatlas/config/applications/api.yaml")),
  ]);
  const before = await readConfiguration();
  const workspace = await startWorkspace(targetRoot);
  try {
    await page.goto(`${workspace.origin}/operations?command=routes`);
    await page.getByLabel("Argument applicationId", { exact: true }).fill("api");
    await page.getByRole("button", { name: "Run operation", exact: true }).click();

    const output = page.getByRole("region", { name: "Operation result" });
    await expect(output).toContainText('"apiVersion":"monoatlas.fastify-route-inspection/v1"', { timeout: 45_000 });
    const candidate = page.getByRole("checkbox", { name: "Select GET /probe", exact: true });
    await expect(candidate).toBeVisible();
    await expect(page.getByText("No declaration exists yet.")).toBeVisible();
    await expect(page.getByText(/After/).first()).toBeVisible();
    await expect(page.getByText(/Success responses: 200 application\/json/)).toBeVisible();
    await candidate.check();
    await page.getByRole("button", { name: "Create review plan for 1 route", exact: true }).click();

    const planReview = page.getByRole("alertdialog", { name: "Create a Fastify route review plan" });
    await expect(planReview).toBeVisible();
    await expect(planReview).toContainText(".monoatlas/fastify-routes-plan.json");
    await planReview.getByRole("button", { name: "Create plan", exact: true }).click();
    await expect(output).toContainText('"kind":"configure-fastify-routes"', { timeout: 45_000 });
    await expect(page.getByText("Saved review plan:")).toBeVisible();
    await expect(readConfiguration()).resolves.toEqual(before);
    await expect(readFile(join(targetRoot, ".monoatlas/fastify-routes-plan.json"), "utf8")).resolves.toContain('"kind": "configure-fastify-routes"');

    await page.getByRole("button", { name: "Open apply operation", exact: true }).click();
    await expect(page.getByLabel("Argument plan.json", { exact: true })).toHaveValue(".monoatlas/fastify-routes-plan.json");
    await page.getByRole("button", { name: "Review and run", exact: true }).click();
    const applyReview = page.getByRole("alertdialog", { name: "Review before running" });
    await expect(applyReview).toBeVisible();
    await applyReview.getByRole("button", { name: "Go back", exact: true }).click();
    await expect(readConfiguration()).resolves.toEqual(before);

    await page.getByRole("checkbox", { name: "--dry-run", exact: true }).check();
    await page.getByRole("button", { name: "Run operation", exact: true }).click();
    await expect(output).toContainText("dry-run", { timeout: 45_000 });
    await expect(output).toContainText("dryRuntrue");
    await expect(output).toContainText("exit 0");
    await expect(readConfiguration()).resolves.toEqual(before);
  } finally {
    await stopWorkspace(workspace.child);
    await rm(targetRoot, { recursive: true, force: true });
  }
});

test("shows actual Git ignore provenance from inspect through Operations", async ({ page }) => {
  test.setTimeout(60_000);
  const targetRoot = await mkdtemp(join(tmpdir(), "monoatlas-explorer-inspect-ignore-"));
  const target = await createIgnoredInspectionWorkspace(targetRoot);
  const workspace = await startWorkspace(targetRoot);
  try {
    await page.goto(`${workspace.origin}/operations?command=inspect&format=json`);
    await page.getByLabel("Argument path", { exact: true }).fill(target);
    await page.getByRole("button", { name: "Run operation", exact: true }).click();
    const output = page.getByRole("region", { name: "Operation result" });
    await expect(output).toContainText("exit 0", { timeout: 30_000 });
    await page.getByRole("button", { name: "Open result field overview", exact: true }).click();
    await page.getByRole("button", { name: "Open result field fileSelection", exact: true }).click();
    await expect(output).toContainText("Excluded · gitignore · untracked");
    await expect(output).toContainText("reasongitignore");
    await page.getByRole("button", { name: "Open result field rule", exact: true }).click();
    await expect(output).toContainText(`pattern${target}`);
    await expect(output).toContainText(`${targetRoot}/.gitignore`);
    await expect(output).toContainText("line1");
  } finally {
    await stopWorkspace(workspace.child);
    await rm(targetRoot, { recursive: true, force: true });
  }
});


test("previews a seed, lets the user cancel review, then writes only after confirmation", async ({ page }) => {
  test.setTimeout(60_000);
  const targetRoot = await mkdtemp(join(tmpdir(), "monoatlas-explorer-seed-acceptance-"));
  const workspace = await startWorkspace(targetRoot);
  try {
    await page.goto(`${workspace.origin}/structure`);
    await page.getByRole("button", { name: "Project", exact: true }).click();
    await page.getByRole("button", { name: "orders", exact: true }).click();
    await page.getByRole("textbox", { name: "Feature name", exact: true }).fill("dispatch");
    const designDownload = page.waitForEvent("download");
    await page.getByRole("link", { name: "Export design JSON", exact: true }).click();
    const exported = JSON.parse(await readFile(await (await designDownload).path(), "utf8")) as RepositoryDesign;

    const expected = createRepositorySeedProject(exported);
    await page.getByRole("button", { name: "Expand all", exact: true }).click();
    const rows = page.locator("[data-tree-path]:enabled").filter({ visible: true });
    const readPaths = () => rows.evaluateAll((items) => items.map((item) => item.getAttribute("data-tree-path")).sort());
    await expect.poll(readPaths).toEqual(expected.entries.map(({ path }) => path).sort());
    await page.getByRole("button", { name: "Preview seed", exact: true }).click();
    const zipDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download seed ZIP" }).click();
    const archive = unzipSync(await readFile(await (await zipDownload).path()));
    expect(Object.keys(archive).sort()).toEqual(expected.entries.map(({ path, kind }) => kind === "file" ? path : path + "/").sort());
    for (const entry of expected.entries.filter(({ kind }) => kind === "file")) {
      expect(strFromU8(archive[entry.path]), entry.path).toBe(entry.content);
    }
    await page.getByRole("button", { name: "Open in Operations" }).click();
    await expect(page.getByRole("main", { name: "Repository operations" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "--dry-run" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "--design" })).toHaveValue("-");
    await expect(page.getByLabel("Seed design JSON", { exact: true })).toHaveValue(/dispatch/);
    await page.getByRole("button", { name: "Run operation", exact: true }).click();

    const output = page.getByRole("region", { name: "Operation result" });
    await expect(output).toContainText('"sourceVersion":"monoatlas.seed/v2"', { timeout: 30_000 });
    await expect(output).toContainText('"pointer":"/dryRun","value":true');
    await expect(output).toContainText("exit 0");
    await expect(readdir(targetRoot)).resolves.toEqual([]);

    await page.getByRole("checkbox", { name: /--dry-run/u }).uncheck();
    await expect(page.getByText(/^npm exec --no -- matlas seed /)).not.toContainText("--dry-run");
    await page.getByRole("button", { name: "Review and run", exact: true }).click();
    const review = page.getByRole("alertdialog", { name: "Review before running" });
    await expect(review).toBeVisible();
    await expect(review).toContainText("seed");
    await review.getByRole("button", { name: "Go back", exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(readdir(targetRoot)).resolves.toEqual([]);

    await page.getByRole("button", { name: "Review and run", exact: true }).click();
    await page.getByRole("alertdialog", { name: "Review before running" })
      .getByRole("button", { name: "Confirm and run", exact: true }).click();
    await expect(output).toContainText('"pointer":"/dryRun","value":false', { timeout: 30_000 });
    await expect(output).toContainText("exit 0");
    expect(await readdir(join(targetRoot, "client/src/features"))).toContain("dispatch");
    expect((await readdir(targetRoot, { recursive: true })).map((path) => path.split("\\").join("/")).sort()).toEqual(expected.entries.map(({ path }) => path).sort());
    for (const entry of expected.entries.filter(({ kind }) => kind === "file")) {
      expect(await readFile(join(targetRoot, entry.path), "utf8"), entry.path).toBe(entry.content);
    }

    const outputDownload = page.waitForEvent("download");
    await output.getByRole("button", { name: "Download full output", exact: true }).click();
    const downloaded = await outputDownload;
    const report = JSON.parse(await readFile(await downloaded.path(), "utf8")) as { sourceVersion: string; fields: unknown[] };
    expect(report.sourceVersion).toBe("monoatlas.seed/v2");
    expect(report.fields).toContainEqual(expect.objectContaining({ pointer: "/dryRun", value: false }));
  } finally {
    await stopWorkspace(workspace.child);
    await rm(targetRoot, { recursive: true, force: true });
  }
});

test("opens and filters a saved run trace locally", async ({ page }) => {
  const workspace = await startWorkspace();
  try {
    await page.goto(`${workspace.origin}/operations`);
    const trace = JSON.stringify({
      apiVersion: "monoatlas.run-event/v1", runId: "a9362992-37dc-4d34-a21e-9882cb048250", seq: 1, eventId: "e1", elapsedMs: 0,
      origin: "root", type: "RUN_OPENED", command: "check",
    }) + "\n";
    await page.getByLabel("Choose a trace file").setInputFiles({
      name: "saved-run.ndjson", mimeType: "text/plain", buffer: Buffer.from(trace),
    });
    await expect(page.getByRole("heading", { name: "Historical trace: saved-run.ndjson" })).toBeVisible();
    await expect(page.getByText(/No final result is retained/)).toBeVisible();
    await expect(page.getByText("#1 RUN_OPENED", { exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "Filter saved trace events by rule" }).fill("RULE-UNKNOWN");
    await expect(page.getByText("No events match these filters.")).toBeVisible();
  } finally {
    await stopWorkspace(workspace.child);
  }
});

test("reconciles one lost admission and reloads retained analysis events without replaying the CLI", async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), "monoatlas-workspace-recovery-"));
  await mkdir(join(root, ".monoatlas"));
  await writeFile(join(root, ".monoatlas/config.yaml"), "invalid: RUN_CANARY");
  const workspace = await startWorkspace(root);
  let starts = 0;
  let lookups = 0;
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname === "/api/runs" && request.method() === "POST") starts += 1;
    if (pathname.startsWith("/api/run-requests/")) lookups += 1;
  });
  try {
    await page.addInitScript(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await original(input, init);
        if (input === "/api/runs" && init?.method === "POST" && response.status === 202) {
          await response.arrayBuffer();
          throw new TypeError("Simulated lost admission response");
        }
        return response;
      };
    });
    await page.goto(`${workspace.origin}/operations?command=repo&format=json`);
    await page.getByRole("button", { name: "Run operation", exact: true }).click();
    const events = page.getByRole("region", { name: "Live analysis events" });
    const result = page.getByRole("region", { name: "Analysis result" });
    await expect(result).toContainText("failed", { timeout: 15_000 });
    await expect(events).toContainText("RUN_TERMINATED");
    await expect(events).not.toContainText("RUN_CANARY");
    await page.reload();
    await expect(result).toContainText("failed");
    await expect(events).toContainText("RUN_OPENED");
    await expect(events).toContainText("RUN_TERMINATED");
    expect(starts).toBe(1);
    expect(lookups).toBeGreaterThan(0);
  } finally {
    await stopWorkspace(workspace.child);
    await rm(root, { recursive: true, force: true });
  }
});
