/*
 * @scenario-id repoatlas-cli-help
 * @targets package:cli
 * @scenario groups root help aliases and explains the repository configuration
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: groups root help aliases and explains the repository configuration
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "@cli/run-cli.js";
import { parseArguments } from "#cli/arguments.js";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];
const cliPath = fileURLToPath(new URL("../../bin/repoatlas.js", import.meta.url));
const commands = [
  "check", "lint", "repo", "typecheck", "dead-code", "rules", "inspect-rule", "tests",
  "inspect", "context", "review", "options", "plan", "validate-plan", "init", "sync", "seed", "reference", "decisions",
];
const helpTargets = [...commands, "help"];

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-help-"));
  roots.push(root);
  return root;
}

function snapshot(root) {
  const entries = [];
  const visit = (directory) => {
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

async function helpText(argv, root = process.cwd()) {
  const output = [];
  await runRepoAtlas({ root, argv, write: (line) => output.push(line) });
  return output.join("\n");
}

afterEach(() => {
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("CLI help", () => {
  it("groups root help aliases and explains the repository configuration", async () => {
    const help = await helpText(["--help"]);
    expect(await helpText([])).toBe(help);
    expect(await helpText(["-h"])).toBe(help);
    expect(await helpText(["help"])).toBe(help);

    for (const command of commands) expect(help).toContain(`repoatlas ${command}`);
    expect(help).not.toMatch(/^ {2}repoatlas(?:\s{2,}|$)/m);
    expect(help).not.toContain("default command");
    expect(help).toContain(".repoatlas/config.yaml");
    expect(help).toMatch(/configuration/i);
    expect(help).toContain("plan --help");
    expect(help).toContain("apply --dry-run");
    for (const commandOption of ["--dry-run", "--no-install-scripts", "--feature", "--schema"]) {
      expect(help).not.toMatch(new RegExp(`^\\s*${commandOption}(?:\\s|$)`, "m"));
    }
  });

  it.each(helpTargets.map((command) => ({
    command,
    usesOptionUsage: ["check", "lint"].includes(command),
  })))("supports equivalent scoped help forms for $command", async ({ command, usesOptionUsage }) => {
    const scoped = await helpText([command, "--help"]);
    expect(await helpText([command, "-h"])).toBe(scoped);
    expect(await helpText(["help", command])).toBe(scoped);
    expect(scoped).toContain(`repoatlas ${command}`);
    expect(scoped).toContain("Usage:");
    expect(scoped).toContain("Examples:");
    expect(scoped).toContain("--help");
    const optionUsage = usesOptionUsage ? scoped.match(new RegExp(`Usage:\\n\\s+repoatlas ${command} \\[options\\]`)) !== null : null;
    expect(optionUsage).toBe(usesOptionUsage ? true : null);
    const eslintArgumentsUsage = usesOptionUsage ? scoped.includes("[eslint args]") : null;
    expect(eslintArgumentsUsage).toBe(usesOptionUsage ? false : null);
  });

  it("documents options only on the commands that accept them", async () => {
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
    expect(reference).toMatch(/Without \.repoatlas\/config\.yaml[\s\S]*preview the default template choices/);
    expect(reference).toMatch(/With \.repoatlas\/config\.yaml[\s\S]*unqualified architecture flags are rejected/);
    expect(reference).toMatch(/application-scoped configure-state request[\s\S]*repoatlas plan --help/);
    expect(reference).not.toContain("repoatlas reference --feature");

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
    expect(inspectRule).toContain("[ID]");
    expect(inspectRule).toContain("--provider-rule ID");
    expect(inspectRule).toContain("Arguments:");

    const tests = await helpText(["tests", "--help"]);
    expect(tests).toContain("schema, example, inspect");
    expect(tests).toContain("tests schema");
    expect(tests).toContain("tests example --profile technical-bridge");
    for (const option of ["--suite ID", "--variant ID", "--gate ID", "--force", "--evidence FILE", "--profile NAME", "--format text|json"]) {
      expect(tests).toContain(option);
    }
    expect(tests).toMatch(/discover requires --suite ID and --variant ID[\s\S]*run requires either --suite ID, optionally narrowed by --variant ID, or --gate ID/);
    expect(tests).toMatch(/verify requires --gate ID and accepts optional --evidence FILE[\s\S]*import requires --evidence FILE/);
    expect(tests).toMatch(/--variant requires --suite[\s\S]*--force is valid only with run --gate/);
    expect(tests).toContain("repoatlas.test-bridge/v1");
    expect(tests).toMatch(/The native Node runner uses the built-in TypeScript loader[\s\S]*Custom commands, configs and loaders require an external runner/);
    expect(tests).toMatch(/tool identity, scope and input fingerprint/);
    expect(tests).toContain("tests discover --suite repository-unit --variant default");
    expect(tests).toContain("tests verify --gate release");

    const plan = await helpText(["plan", "--help"]);
    expect(plan).toContain("configure-library");
    expect(plan).toContain("configure-state");
    expect(plan).toContain('"scope": {');
    expect(plan).toContain('"kind": "repository"');
    expect(plan).toMatch(/Repository configure-state uses scope/);
    expect(plan).toMatch(/consumer\/lifecycle work/);
    expect(plan).toContain("retaining semantic tasks and skipping checks");
    expect(plan).toContain("configure-architecture");
    expect(plan).toContain("configure-testing-system");
    expect(plan).toContain("If it has no operations, apply is unavailable");

    const apply = await helpText(["apply", "--help"]);
    expect(apply).toMatch(/requires-work library, state, or architecture plans/);
    expect(apply).toMatch(/requires-work plans retain their semantic tasks and skip verification/);

    const rules = await helpText(["rules", "--help"]);
    expect(rules).toContain("--format text|json");
    expect(rules).toContain("families and subjects");
  });

  it("documents native lint autofix and the check-only execution switches", async () => {
    const lint = await helpText(["lint", "--help"]);
    expect(lint).toMatch(/--cache and additional file patterns are rejected before execution/);
    expect(lint).toContain("repoatlas lint --eslint-only --fix");
    expect(lint).toContain("Write native ESLint autofixes");
    expect(lint).toContain("repoatlas lint --eslint-only");

    const check = await helpText(["check", "--help"]);
    expect(check).toContain("--checks-only");
    expect(check).toContain("--eslint-only");
    expect(check).toMatch(/--fix is available only with repoatlas lint/);
  });

  it("rejects incompatible lint fix options and reference overrides for configured workspaces without writes", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".repoatlas"));
    const configPath = path.join(root, ".repoatlas/config.yaml");
    fs.writeFileSync(configPath, JSON.stringify(repositoryModelConfig({
      apps: [{ id: "client", workspaceId: "client", root: "client", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    })));
    const before = snapshot(root);

    const lint = await runRepoAtlas({ root, argv: ["lint", "--checks-only", "--fix"], write() {} });
    expect(lint.ok).toBe(false);
    expect(lint.errors).toContainEqual(expect.objectContaining({
      code: "unsupported-arguments",
      message: expect.stringMatching(/--fix/),
    }));
    const lintPath = await runRepoAtlas({ root, argv: ["lint", "client/src/features/orders/index.js"], write() {} });
    expect(lintPath.ok).toBe(false);
    expect(lintPath.errors).toContainEqual(expect.objectContaining({
      code: "unsupported-arguments",
      message: expect.stringMatching(/client\/src\/features\/orders\/index\.js/),
    }));
    const reference = await runRepoAtlas({ root, argv: ["reference"], write() {} });
    expect(reference.ok).toBe(true);
    expect(reference.reference.applications.map(({ id }) => id)).toEqual(["client"]);
    await expect(runRepoAtlas({ root, argv: ["reference", "--feature", "orders"], write() {} }))
      .rejects.toThrow(/Repository reference uses each declared application and unit/);
    expect(snapshot(root)).toEqual(before);
  });

  it("allows reference flags to preview the default template without configuration", async () => {
    const root = temporaryRoot();
    const result = await runRepoAtlas({
      root,
      argv: ["reference", "--feature", "orders", "--extension", "backend-integration=true"],
      write() {},
    });

    expect(result.ok).toBe(true);
    expect(result.reference.nodes.map(({ path: nodePath }) => nodePath))
      .toContain("src/features/orders/infrastructure/api");
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("shows the explicit application selector shape for add-feature plans", async () => {
    const plan = await helpText(["plan", "--help"]);
    expect(plan).toContain('"applicationId":"renderer"');
    expect(plan).toContain("repoatlas plan feature.request.json");
    expect(plan).toContain("even when the repository has one application");
    expect(plan).toContain('"kind":"add-feature","feature":"billing"');
  });

  it("rejects unknown help targets and extra help arguments with usage", async () => {
    await expect(helpText(["help", "unknown-command"])).rejects.toThrow(/Usage:.*help/i);
    await expect(helpText(["help", "seed", "extra"])).rejects.toThrow(/Usage:.*help/i);
  });

  it.each([
    ["check", "--dry-run"],
    ["init", "--format", "json"],
    ["repo", "--feature", "orders"],
  ])("rejects command-inappropriate options with a scoped help hint: %j", async (...argv) => {
    const root = temporaryRoot();
    await expect(runRepoAtlas({ root, argv, write() {} })).rejects.toThrow(/--help/);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("keeps help safe with invalid configuration and a throwing extension", () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), "architecture: [\n");
    fs.writeFileSync(path.join(root, ".repoatlas/index.js"), 'throw new Error("Help must not load extensions");\n');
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
    const output = [];
    const formattedRun = await runRepoAtlas({ root, argv: ["--format=text"], write: (line) => output.push(line) });
    expect(formattedRun.command).toBe("check");
    expect(output.join("\n")).not.toMatch(/^\s*\{/);
  });

  it("forwards ESLint options and the command separator only for lint/check", () => {
    expect(parseArguments(["lint", "--fix", "--cache"])).toMatchObject({
      command: "lint",
      forwarded: ["--fix", "--cache"],
    });
    expect(() => parseArguments(["check", "--eslint-only", "--fix"])).toThrow(/Unknown repoatlas check option/);
    expect(parseArguments(["lint", "--", "--help", "--fix"]).forwarded).toEqual([
      "--", "--help", "--fix",
    ]);
    expect(() => parseArguments(["repo", "--", "--help"])).toThrow(/repoatlas repo --help/);
  });
});
