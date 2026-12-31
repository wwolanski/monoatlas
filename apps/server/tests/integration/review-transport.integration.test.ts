/*
 * @scenario-id server-review-transport
 * @targets application:server
 * @scenario Compare persisted analysis evidence through the CLI and the local workspace server.
 * @flow Save reports → review and select fields → fetch the server's captured output.
 * @expect Qualifications, raw findings and validation failures survive the transport.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

import { analyzeRepository } from "@monoatlas/analyzer";
import { linkConsumerTypeScript } from "../../../../scripts/acceptance/fixtures/typescript.mjs";
import { explicitFixtureConfig } from "../../../../tests/support/explicit-fixture-config.js";
import { createWorkspaceServer } from "../../src/app/assembly/workspace.ts";

function jsonRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected a JSON object");
  return value as Record<string, unknown>;
}

const cli = fileURLToPath(new URL("../../../../packages/cli/bin/matlas.js", import.meta.url));

test("preserves review qualifications through CLI and Operations", async () => {
  const root = await mkdtemp(join(tmpdir(), "monoatlas-review-transport-"));
  const reports = await mkdtemp(join(tmpdir(), "monoatlas-real-reports-"));
  let server: Awaited<ReturnType<typeof createWorkspaceServer>> | undefined;
  try {
    const owner = { kind: "application", applicationId: "storefront" };
    const file = "apps/storefront/src/a.ts";
    const finding = { ruleId: "RULE-A", message: "Finding", location: { file },
      evidence: { repositoryOwner: owner, ruleApplicationId: "application-a" } };
    const control = { ruleId: "RULE-A", scope: { kind: "application", id: "storefront" }, enabled: true, severity: "error", exceptions: [] };
    const record = { ruleId: "RULE-A", ruleApplicationId: "application-a", owner, executor: { provider: "monoatlas", integration: "native", rule: "fixture" },
      status: "completed", scope: { kind: "paths", paths: [file], exceptions: [], coverage: "observed" } };
    const common = { apiVersion: "monoatlas.analysis/v2", version: "2.0.0", status: "observed", ok: true, errors: [], command: "check", scope: { full: true },
      configuration: { fingerprint: "config" }, freshness: { status: "current", fingerprint: "input", toolchainFingerprint: "toolchain" },
      policy: { apiVersion: "monoatlas.analysis-policy/v1", status: "observed", controls: [control] },
      workspace: { selection: { status: "observed", digest: "selection" } }, execution: { records: [record] },
      coverage: { apiVersion: "monoatlas.workspace-coverage/v1", repoWide: false, repositoryExecutors: [], owners: [], excluded: [],
        selection: { status: "observed", digest: "selection" } } };
    await writeFile(join(root, "before.json"), JSON.stringify({ ...common, diagnostics: [finding] }));
    await writeFile(join(root, "after.json"), JSON.stringify({ ...common, diagnostics: [] }));
    await writeFile(join(root, "invalid.json"), JSON.stringify({ ...common, apiVersion: "monoatlas.analysis/v99", diagnostics: [] }));
    const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
    const args = ["review", "before.json", "after.json"];
    expect(run(...args)).toContain("Violation removed in the observed scope");
    const full = jsonRecord(JSON.parse(run(...args, "--format=json", "--full")) as unknown);
    const findings = jsonRecord(full.findings);
    expect(findings.resolved).toEqual([finding]);
    expect(findings.qualifications).toEqual([expect.objectContaining({ status: "removed-in-observed-scope", finding })]);
    const selected = jsonRecord(JSON.parse(run(...args, "--select", "/findings/qualifications")) as unknown);
    expect(selected.value).toEqual(findings.qualifications);
    run(...args, "--output", "comparison.json");
    expect(JSON.parse(await readFile(join(root, "comparison.json"), "utf8"))).toEqual(full);
    expect(jsonRecord(JSON.parse(run("report", "comparison.json", "--select", "/findings/qualifications")) as unknown).value).toEqual(findings.qualifications);

    const staticRoot = join(root, "static");
    await mkdir(staticRoot);
    await writeFile(join(staticRoot, "index.html"), "<h1>Review</h1>");
    server = await createWorkspaceServer({ repositoryRoot: root, staticRoot, cliPath: cli, port: 0,
      runTimeoutMs: 10000, outputDirectory: join(root, "server-output") });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const headers = { origin, "x-monoatlas-token": server.token, "content-type": "application/json" };
    const submit = async (command: string[]) => {
      const response = await fetch(`${origin}/api/runs`, { method: "POST", headers, body: JSON.stringify({ args: command }) });
      expect(response.status).toBe(202);
      const { id } = await response.json() as { id: string };
      for (let attempt = 0; attempt < 200; attempt++) {
        const result = await (await fetch(`${origin}/api/runs/${id}`, { headers })).json() as { state: string; stdout: string; exitCode: number };
        if (result.state === "completed") return result;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("Review run did not finish");
    };
    const remote = await submit([...args, "--format=json", "--full"]);
    expect(remote.exitCode).toBe(0);
    expect(JSON.parse(remote.stdout)).toEqual(full);
    linkConsumerTypeScript(root);
    const config = explicitFixtureConfig({ applications: {}, typescript: { projects: [], lintProject: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } } });
    await mkdir(join(root, ".monoatlas"), { recursive: true });
    await writeFile(join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    await writeFile(join(root, "actual.js"), "export const value = 1;\n");
    const actualBefore = await analyzeRepository({ root });
    await writeFile(join(root, "actual.js"), "export const value = 2;\n");
    const actualAfter = await analyzeRepository({ root });
    expect(actualBefore.errors).toEqual([]);
    expect(actualAfter.errors).toEqual([]);
    const actualBeforePath = join(reports, "before.json"), actualAfterPath = join(reports, "after.json");
    await writeFile(actualBeforePath, JSON.stringify(actualBefore));
    await writeFile(actualAfterPath, JSON.stringify(actualAfter));
    const actualArgs = ["review", actualBeforePath, actualAfterPath, "--format=json", "--full"];
    const actualCli = jsonRecord(JSON.parse(run(...actualArgs)) as unknown);
    const actualRemote = await submit(actualArgs);
    expect(actualRemote.exitCode).toBe(0);
    expect(JSON.parse(actualRemote.stdout)).toEqual(actualCli);
    expect(jsonRecord(actualCli.validation).status).toBe("valid");
    const invalid = await submit(["review", "before.json", "invalid.json", "--format=json", "--full"]);
    expect(invalid.exitCode).not.toBe(0);
    expect(JSON.parse(invalid.stdout)).toMatchObject({ status: "invalid", validation: { status: "invalid" }, findings: { qualifications: [] } });
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
    await rm(reports, { recursive: true, force: true });
  }
}, 30000);
