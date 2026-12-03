/*
 * @scenario-id operations-workspace-local-cli
 * @targets application:web, application:server
 * @scenario runs repository commands through the built local workspace, including a reviewed mutation
 * @flow Built desktop workspace → same-origin local service → canonical RepoAtlas CLI → rendered result and downloaded output.
 * @expect read results persist across navigation and a confirmed mutation changes only its disposable repository
 */

import { createRepositorySeedProject, type RepositoryDesign } from "@repoatlas/analyzer/architecture";
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const serverEntry = fileURLToPath(new URL("../../../server/src/app/bootstrap/start.ts", import.meta.url));
const legacyDraft = readFileSync(new URL("./fixtures/legacy-workspace-draft.json", import.meta.url), "utf8");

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

test("runs a guided read-only command through the built local workspace", async ({ page }) => {
  test.setTimeout(60_000);
  const workspace = await startWorkspace();
  try {
    await page.goto(`${workspace.origin}/operations?command=rules&search=testing&format=json`);

    await expect(page.getByRole("main", { name: "Repository operations" })).toBeVisible();
    await expect(page.getByText("repoatlas rules", { exact: false }).first()).toBeVisible();

    const search = page.getByLabel("--search", { exact: true });
    await expect(search).toHaveValue("testing");
    const format = page.getByLabel("--format", { exact: true });
    await expect(format).toHaveValue("json");

    await search.fill("TEST-007");
    const commandPreview = page.getByText("npm exec --no -- repoatlas rules --search TEST-007 --format json", { exact: true });
    await expect(commandPreview).toBeVisible();
    await page.getByRole("button", { name: "Run operation", exact: true }).click();

    const output = page.getByRole("region", { name: "Operation result" });
    await expect(output).toContainText('"apiVersion":"repoatlas.rule-discovery/v3"', { timeout: 30_000 });
    await expect(output).toContainText('"id":"TEST-007"');
    await expect(output).toContainText("exit 0");

    const outputDownload = page.waitForEvent("download");
    await output.getByRole("button", { name: "Download full output", exact: true }).click();
    const downloaded = await outputDownload;
    expect(downloaded.suggestedFilename()).toMatch(/^repoatlas-rules-.*-stdout\.txt$/u);
    expect(await readFile(await downloaded.path(), "utf8")).toContain('"id":"TEST-007"');

    await page.getByRole("link", { name: "Structure", exact: true }).click();
    await expect(page).toHaveURL(/\/structure$/);
    await expect(page.getByRole("main", { name: "Repository explorer" })).toBeVisible();

    await page.getByRole("link", { name: "Operations", exact: true }).click();
    await expect(page).toHaveURL(/\/operations$/);
    await expect(page.getByRole("region", { name: "Operation result" })).toContainText('"id":"TEST-007"');
  } finally {
    await stopWorkspace(workspace.child);
  }
});


test("previews a seed, lets the user cancel review, then writes only after confirmation", async ({ page }) => {
  test.setTimeout(60_000);
  const targetRoot = await mkdtemp(join(tmpdir(), "repoatlas-web-seed-acceptance-"));
  const workspace = await startWorkspace(targetRoot);
  try {
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
      key: "repoatlas.structure.draft.v1",
      value: legacyDraft,
    });
    await page.goto(`${workspace.origin}/structure`);
    await page.getByRole("tab", { name: "Project", exact: true }).click();
    await page.getByRole("button", { name: "orders", exact: true }).click();
    await page.getByRole("textbox", { name: "Feature name", exact: true }).fill("dispatch");
    const designDownload = page.waitForEvent("download");
    await page.getByRole("link", { name: "Export design JSON", exact: true }).click();
    const exported = JSON.parse(await readFile(await (await designDownload).path(), "utf8")) as RepositoryDesign;
    expect(exported.config.applications.client.units).toEqual(["dispatch"]);
    const expected = createRepositorySeedProject(exported);
    await page.getByRole("button", { name: "Expand all", exact: true }).click();
    const rows = page.locator("[data-tree-path]:enabled").filter({ visible: true });
    const readPaths = () => rows.evaluateAll((items) => items.map((item) => item.getAttribute("data-tree-path")).sort());
    await expect.poll(readPaths).toEqual(expected.entries.map(({ path }) => path).sort());
    await page.getByRole("button", { name: "Preview seed", exact: true }).click();
    await page.getByRole("button", { name: "Open in Operations" }).click();
    await expect(page.getByRole("main", { name: "Repository operations" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "--dry-run" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "--design" })).toHaveValue("-");
    await expect(page.getByLabel("Seed design JSON", { exact: true })).toHaveValue(/dispatch/);
    await page.getByRole("button", { name: "Run operation", exact: true }).click();

    const output = page.getByRole("region", { name: "Operation result" });
    await expect(output).toContainText('"sourceVersion":"repoatlas.seed/v2"', { timeout: 30_000 });
    await expect(output).toContainText('"pointer":"/dryRun","value":true');
    await expect(output).toContainText("exit 0");
    await expect(readdir(targetRoot)).resolves.toEqual([]);

    await page.getByRole("checkbox", { name: /--dry-run/u }).uncheck();
    await expect(page.getByText(/^npm exec --no -- repoatlas seed /)).not.toContainText("--dry-run");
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
    expect(report.sourceVersion).toBe("repoatlas.seed/v2");
    expect(report.fields).toContainEqual(expect.objectContaining({ pointer: "/dryRun", value: false }));
  } finally {
    await stopWorkspace(workspace.child);
    await rm(targetRoot, { recursive: true, force: true });
  }
});
