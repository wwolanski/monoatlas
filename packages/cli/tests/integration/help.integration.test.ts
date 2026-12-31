/*
 * @scenario-id monoatlas-cli-help
 * @targets package:cli
 * @scenario leads with check and lists additional command groups
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect Top-level help shows check first and keeps command group help available.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { parseArguments } from "#cli/arguments.js";
import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
function expectedCliVersion() {
  const manifest: unknown = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  if (!isRecord(manifest) || typeof manifest.version !== "string") throw new Error("Missing CLI version");
  return manifest.version;
}

const cliPath = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));
const taskCommands = {
  explore: ["context", "inspect", "options", "reference", "decisions"],
  policy: ["rules", "inspect-rule"],
  verify: ["check", "lint", "repo", "typecheck", "dead-code", "review", "tests", "report", "watch"],
  change: ["plan", "validate-plan", "apply", "recover-plan"],
  setup: ["init", "config", "sync", "seed"],
};
const helpTargets = [...Object.values(taskCommands).flat(), "help"];

function referenceFields(result: unknown, collection: "applications" | "nodes", field: "id" | "path") {
  if (!isRecord(result) || !isRecord(result.reference)) throw new Error("Missing CLI reference");
  const items = result.reference[collection];
  if (!Array.isArray(items)) throw new Error(`Missing reference.${collection}`);
  return items.map((item: unknown) => {
    if (!isRecord(item) || typeof item[field] !== "string") throw new Error(`Invalid reference.${collection}.${field}`);
    return item[field];
  });
}

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-help-"));
  roots.push(root);
  return root;
}

function snapshot(root: string) {
  const entries: ([string, "directory"] | [string, "file", Buffer])[] = [];
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute);
      if (entry.isDirectory()) {
        entries.push([relative, "directory"]);
        visit(absolute);
      } else {
        entries.push([relative, "file", fs.readFileSync(absolute)]);
      }
    }
  };
  visit(root);
  return entries.sort(([left], [right]) => left.localeCompare(right));
}

async function helpText(argv: readonly string[], root = process.cwd()) {
  const output: string[] = [];
  await runMonoAtlas({ root, argv, write: (line) => output.push(line) });
  return output.join("\n");
}

afterEach(() => {
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("CLI help", () => {
  it("leads with check and lists additional command groups", async () => {
    const help = await helpText(["--help"]);
    expect(await helpText([])).toBe(help);
    expect(await helpText(["-h"])).toBe(help);
    expect(await helpText(["help"])).toBe(help);
    expect(help).toMatch(/Usage:\n {2}matlas check \[options\] +Run enabled architecture, structure and code quality checks\./);
    expect(help.indexOf("matlas check")).toBeLessThan(help.indexOf("More commands:"));
    expect(help).toContain("context, inspect, options");
    expect(help).toContain("rules, inspect-rule");

    for (const [group, commands] of Object.entries(taskCommands)) {
      expect(help).toContain(`matlas help ${group}`);
      const menu = await helpText(["help", group]);
      for (const command of commands) {
        expect(menu).toContain(`matlas help ${group} ${command}`);
        expect(await helpText(["help", group, command])).toBe(await helpText([command, "--help"]));
      }
    }
    expect(help).not.toContain(".monoatlas/config.yaml");
    expect(help).not.toContain(".monoatlas/AGENTS.md");
    expect(help).toContain("matlas help output");
    expect(help).toContain("matlas --version");
    expect(help.trim().split("\n").length).toBeLessThanOrEqual(15);
  });

  it("prints the CLI package version through the programmatic API", async () => {
    const root = temporaryRoot();
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["--version"], write: (line) => output.push(line) });
    expect(result).toMatchObject({ command: "version", ok: true, errors: [], diagnostics: [] });
    expect(output).toEqual([`MonoAtlas CLI ${expectedCliVersion()}`]);
  });

  it("prints the same version from the executable in empty and configured directories without writes", () => {
    const root = temporaryRoot();
    const empty = path.join(root, "empty");
    const configured = path.join(root, "configured");
    const state = path.join(root, "state");
    fs.mkdirSync(empty);
    fs.mkdirSync(path.join(configured, ".monoatlas"), { recursive: true });
    fs.writeFileSync(path.join(configured, ".monoatlas/config.yaml"), "not-valid: true\n");
    const invoke = (cwd: string) => spawnSync(process.execPath, [cliPath, "--version"], {
      cwd, encoding: "utf8", timeout: 5000,
      env: { ...process.env, MONOATLAS_RUN_TRACE: "1", XDG_STATE_HOME: state },
    });
    const emptyResult = invoke(empty);
    const configuredBefore = snapshot(configured);
    const configuredResult = invoke(configured);
    expect(emptyResult.status, emptyResult.stderr).toBe(0);
    expect(configuredResult.status, configuredResult.stderr).toBe(0);
    expect(emptyResult.stdout).toBe(`MonoAtlas CLI ${expectedCliVersion()}\n`);
    expect(configuredResult.stdout).toBe(emptyResult.stdout);
    expect(emptyResult.stderr).toBe("");
    expect(configuredResult.stderr).toBe("");
    expect(snapshot(configured)).toEqual(configuredBefore);
    expect(fs.existsSync(path.join(state, "monoatlas"))).toBe(false);
  });

  it("discovers shared output options and documents the supported report options", async () => {
    const output = await helpText(["help", "output"]);
    expect(output).toContain("--output FILE");
    expect(output).toContain("--full");
    expect(output).toContain("--select POINTER");
    expect(output).toContain("--limit N");
    expect(output).toContain("--offset N");
    expect(output).toContain("monoatlas.output-page/v1");
    expect(output).toContain("UTF-16 code units");
    const review = await helpText(["review", "--help"]);
    expect(review).toContain("matlas repo --output /tmp/before.json");
    const report = await helpText(["report", "--help"]);
    expect(report).toContain("matlas report <file> [options]");
    expect(report).toContain("--select POINTER");
    expect(report).not.toContain("--output FILE");
  });
  it.each(helpTargets.map((command) => ({
    command,
    usesOptionUsage: ["check", "lint"].includes(command),
  })))("supports equivalent scoped help forms for $command", async ({ command, usesOptionUsage }) => {
    const scoped = await helpText([command, "--help"]);
    expect(await helpText([command, "-h"])).toBe(scoped);
    expect(await helpText(["help", command])).toBe(scoped);
    expect(scoped).toContain(`matlas ${command}`);
    expect(scoped).toContain("Usage:");
    expect(scoped).toContain("Examples:");
    expect(scoped).toContain("--help");
    const optionUsage = usesOptionUsage ? scoped.match(new RegExp(`Usage:\\n\\s+matlas ${command} \\[options\\]`)) !== null : null;
    expect(optionUsage).toBe(usesOptionUsage ? true : null);
    const eslintArgumentsUsage = usesOptionUsage ? scoped.includes("[eslint args]") : null;
    expect(eslintArgumentsUsage).toBe(usesOptionUsage ? false : null);
  });

  it("documents options only on the commands that accept them", async () => {
    const watch = await helpText(["watch", "--help"]);
    expect(watch).toContain("--check");
    expect(watch).toMatch(/foreground until stopped/i);

    const seed = await helpText(["seed", "--help"]);
    for (const option of ["--dry-run", "--feature", "--layer", "--blueprint", "--decision", "--feature-decision", "--extension", "--format", "--help"]) {
      expect(seed).toContain(option);
    }
    expect(seed).toMatch(/--decision[\s\S]*repository\/template-scoped/);
    expect(seed).toMatch(/--feature-decision[\s\S]*requires --feature/);

    const init = await helpText(["init", "--help"]);
    expect(init).toContain("--proposal");
    expect(init).toContain("--no-install-scripts");
    expect(init).toContain("--format");
    expect(init).toMatch(/--proposal is read-only/i);
    expect(init).toMatch(/without --proposal[\s\S]*writes missing configuration/i);

    expect(seed).toMatch(/writes source, package and configuration files/i);
    const reference = await helpText(["reference", "--help"]);
    expect(reference).toContain("--feature");
    expect(reference).toContain("--feature-decision");
    expect(reference).not.toContain("--dry-run");
    expect(reference).toMatch(/Without \.monoatlas\/config\.yaml[\s\S]*preview the default template choices/);
    expect(reference).toMatch(/With \.monoatlas\/config\.yaml[\s\S]*unqualified architecture flags are rejected/);
    expect(reference).toContain("matlas help plan configure-state");
    expect(reference).not.toContain("matlas reference --feature");

    const decisions = await helpText(["decisions", "--help"]);
    expect(decisions).toContain("--schema");
    expect(decisions).not.toContain("--feature");

    for (const command of ["inspect", "options"]) {
      const scoped = await helpText([command, "--help"]);
      expect(scoped).toContain(`<path>`);
      expect(scoped).toContain("Arguments:");
      expect(scoped).toMatch(/--format[^\n]*default[^\n]*json/i);
      expect(scoped).toMatch(/read-only/i);
    }

    const inspectRule = await helpText(["inspect-rule", "--help"]);
    expect(inspectRule).toContain("<ID> [options] | --workspace ID [options] | --provider-rule ID [options]");
    expect(inspectRule).toContain("--provider-rule ID");
    expect(inspectRule).toContain("Arguments:");

    const tests = await helpText(["tests", "--help"]);
    expect(tests).toContain("matlas help tests schema");
    expect(tests).toContain("matlas help tests run");
    expect(tests).not.toContain("--suite ID");

    const plan = await helpText(["plan", "--help"]);
    expect(plan).toContain("matlas help plan configure-library");
    expect(plan).toContain("matlas help plan configure-testing-system");
    expect(plan).not.toContain("Request JSON:");

    const apply = await helpText(["apply", "--help"]);
    expect(apply).toMatch(/current preconditions, explicit automatic operations/);
    expect(apply).toMatch(/requires-work plans retain their semantic tasks and skip verification/);

    const rules = await helpText(["rules", "--help"]);
    expect(rules).toContain("--format text|json");
    expect(rules).toContain("--search QUERY");
  });

  it("documents native lint autofix and the check-only execution switches", async () => {
    const lint = await helpText(["lint", "--help"]);
    expect(lint).toMatch(/--cache and additional file patterns are rejected before execution/);
    expect(lint).toContain("matlas lint --eslint-only --fix");
    expect(lint).toContain("Write native ESLint autofixes");
    expect(lint).toContain("--file PATH");
    expect(lint).toContain("Requires exactly one --owner and --eslint-only");
    expect(lint).toContain("matlas lint --eslint-only");

    const check = await helpText(["check", "--help"]);
    expect(check).toContain("--checks-only");
    expect(check).toContain("--eslint-only");
    expect(check).toMatch(/--fix is available only with matlas lint/);
  });

  it("rejects incompatible lint fix options and reference overrides for configured workspaces without writes", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    const configPath = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(configPath, JSON.stringify(repositoryModelConfig({
      apps: [{ id: "client", workspaceId: "client", root: "client", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    })));
    const before = snapshot(root);

    const invalidCheck = await runMonoAtlas({ root, argv: ["check", "--cache"], write() {} });
    expect(invalidCheck.errors).toContainEqual(expect.objectContaining({ code: "unsupported-arguments" }));
    expect(fs.existsSync(path.join(root, ".monoatlas/.cache"))).toBe(false);
    const lint = await runMonoAtlas({ root, argv: ["lint", "--checks-only", "--fix"], write() {} });
    expect(lint.ok).toBe(false);
    expect(lint.errors).toContainEqual(expect.objectContaining({
      code: "unsupported-arguments",
      message: expect.stringMatching(/--fix/),
    }));
    const lintPath = await runMonoAtlas({ root, argv: ["lint", "client/src/features/orders/index.js"], write() {} });
    expect(lintPath.ok).toBe(false);
    expect(lintPath.errors).toContainEqual(expect.objectContaining({
      code: "unsupported-arguments",
      message: expect.stringMatching(/client\/src\/features\/orders\/index\.js/),
    }));
    const reference = await runMonoAtlas({ root, argv: ["reference"], write() {} });
    expect(reference.ok).toBe(true);
    expect(referenceFields(reference, "applications", "id")).toEqual(["client"]);
    await expect(runMonoAtlas({ root, argv: ["reference", "--feature", "orders"], write() {} }))
      .rejects.toThrow(/Repository reference uses each declared application and unit/);
    expect(snapshot(root)).toEqual(before);
  });

  it("allows reference flags to preview the default template without configuration", async () => {
    const root = temporaryRoot();
    const result = await runMonoAtlas({
      root,
      argv: ["reference", "--feature", "orders", "--extension", "backend-integration=true"],
      write() {},
    });

    expect(result.ok).toBe(true);
    expect(referenceFields(result, "nodes", "path"))
      .toContain("src/features/orders/infrastructure/api");
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("routes testing topics to their own usages and options", async () => {
    const run = await helpText(["tests", "run", "--help"]);
    expect(await helpText(["help", "tests", "run"])).toBe(run);
    expect(await helpText(["help", "verify", "tests", "run"])).toBe(run);
    expect(await helpText(["tests", "run", "--suite", "repository-unit", "-h"])).toBe(run);
    expect(run).toContain("matlas tests run --suite ID [--variant ID]");
    expect(run).toContain("matlas tests run --gate ID [--force]");
    expect(run).not.toContain("--evidence");

    const discover = await helpText(["help", "tests", "discover"]);
    expect(discover).toContain("--suite ID [--variant ID]");
    expect(discover).not.toContain("--gate");
    const inspect = await helpText(["help", "tests", "inspect"]);
    expect(inspect).toContain("matlas tests inspect [--file PATH]");
    expect(inspect).not.toContain("--suite");
    const example = await helpText(["help", "tests", "example"]);
    expect(example).toContain("matlas tests example --profile technical-bridge");
    expect(example).not.toContain("--gate");
    const verify = await helpText(["help", "tests", "verify"]);
    expect(verify).toContain("--gate ID [--evidence FILE]");
    const importHelp = await helpText(["help", "tests", "import"]);
    expect(importHelp).toContain("--evidence FILE");
    expect(importHelp).not.toContain("--gate");
  });

  it("lists testing migration and explains preview, saving and application", async () => {
    expect(await helpText(["tests", "--help"])).toContain("matlas help tests migrate");
    const migrate = await helpText(["tests", "migrate", "--help"]);
    expect(await helpText(["help", "tests", "migrate"])).toBe(migrate);
    expect(migrate).toContain("matlas tests migrate [--profile preserve|recommended] [--save FILE] [--apply]");
    expect(migrate).toContain("The default profile is preserve");
    expect(migrate).toContain("--save FILE");
    expect(migrate).not.toContain("--suite");
  });

  it("shows request JSON only for the selected plan kind", async () => {
    const plan = await helpText(["plan", "add-feature", "--help"]);
    expect(await helpText(["help", "change", "plan", "add-feature"])).toBe(plan);
    expect(await helpText(["help", "plan", "add-feature"])).toBe(plan);
    expect(plan).toContain('"applicationId": "client"');
    expect(plan).toContain("matlas plan add-feature.request.json");
    expect(plan).toContain("even when the repository has one application");
    expect(plan).toContain('"kind": "add-feature"');
    expect(plan).not.toContain('"kind": "configure-tests"');
    expect(await helpText(["plan", "request.json", "--help"])).toBe(await helpText(["plan", "--help"]));
  });

  it("documents canonical owner architecture for server and package plan requests", async () => {
    const addServer = await helpText(["plan", "add-server", "--help"]);
    expect(addServer).toContain('"apiVersion": "monoatlas.server-seed-design/v2"');
    expect(addServer).toContain('"extensions"');
    expect(addServer).toContain('"http"');
    const server = await helpText(["plan", "configure-server", "--help"]);
    expect(server).toContain('"extensions"');
    expect(server).toContain('"http"');
    expect(server).toContain('"rate-limit"');
    expect(server).toContain("canonical node-server owner architecture");
    const pkg = await helpText(["plan", "configure-package", "--help"]);
    expect(pkg).toContain('"package-policy"');
    expect(pkg).toContain('"public-imports"');
    expect(pkg).toContain('"allowed-dependencies"');
  });

  it("rejects unknown help targets and extra help arguments with usage", async () => {
    await expect(helpText(["help", "unknown-command"])).rejects.toThrow(/Usage:.*help/i);
    await expect(helpText(["help", "seed", "extra"])).rejects.toThrow(/Usage:.*help/i);
    await expect(helpText(["help", "setup", "tests"])).rejects.toThrow(/Usage:.*help/i);
    await expect(helpText(["tests", "missing", "--help"])).rejects.toThrow(/Usage:.*help/i);
  });

  it.each([
    ["check", "--dry-run"],
    ["init", "--format", "json"],
    ["repo", "--feature", "orders"],
  ])("rejects command-inappropriate options with a scoped help hint: %j", async (...argv) => {
    const root = temporaryRoot();
    await expect(runMonoAtlas({ root, argv, write() {} })).rejects.toThrow(/--help/);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("keeps help safe with invalid configuration and a throwing extension", () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "architecture: [\n");
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Help must not load extensions");\n');
    const before = snapshot(root);

    for (const argv of [[], ["seed", "--help"], ["help", "init"]]) {
      const result = spawnSync(process.execPath, [cliPath, ...argv], { cwd: root, encoding: "utf8" });
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain("Usage:");
      expect(snapshot(root)).toEqual(before);
    }
  });

  it("consumes check's text format option when the command is omitted", async () => {
    const root = temporaryRoot();
    const output: string[] = [];
    const formattedRun = await runMonoAtlas({ root, argv: ["--format=text"], write: (line) => output.push(line) });
    expect(formattedRun.command).toBe("check");
    expect(output.join("\n")).not.toMatch(/^\s*\{/);
  });

  it("forwards ESLint options and the command separator only for lint/check", () => {
    expect(parseArguments(["lint", "--fix", "--cache"])).toMatchObject({
      command: "lint",
      forwarded: ["--fix", "--cache"],
    });
    expect(() => parseArguments(["check", "--eslint-only", "--fix"])).toThrow(/Unknown matlas check option/);
    expect(parseArguments(["lint", "--", "--help", "--fix"]).forwarded).toEqual([
      "--", "--help", "--fix",
    ]);
    expect(() => parseArguments(["repo", "--", "--help"])).toThrow(/matlas repo --help/);
  });
});
