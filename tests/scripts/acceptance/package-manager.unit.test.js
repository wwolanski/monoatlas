import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolvePackageManager } from "../../../scripts/acceptance/package-manager.mjs";

const fixtureRoots = [];

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-package-manager-"));
  fixtureRoots.push(root);
  return root;
}

function fakeCli(filename) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, "// package-manager fixture\n");
  return filename;
}

afterEach(() => {
  for (const root of fixtureRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("resolvePackageManager", () => {
  it("prefers npm_execpath when it names an existing npm-cli.js", () => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "node-bin", "node");
    const cli = fakeCli(path.join(root, "global npm", "npm", "bin", "npm-cli.js"));

    expect(resolvePackageManager("npm", { nodePath, env: { npm_execpath: cli, npm_config_user_agent: "npm/11.0.0 node/v24.0.0" } }))
      .toEqual({ executable: nodePath, args: [cli] });
  });

  it("does not trust npm_execpath inherited from pnpm", () => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "node-bin", "node");
    const fallback = fakeCli(path.join(root, "node-bin", "node_modules", "npm", "bin", "npm-cli.js"));
    const foreignNpmCli = fakeCli(path.join(root, "pnpm", "npm-cli.js"));

    expect(resolvePackageManager("npm", { nodePath, env: {
      npm_execpath: foreignNpmCli,
      npm_config_user_agent: "pnpm/10.0.0 npm/? node/v24.0.0",
    } })).toEqual({ executable: nodePath, args: [fallback] });
  });

  it("finds Corepack beside the npm installation selected by npm node@VERSION", () => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "node package", "bin", "node");
    const npmCli = fakeCli(path.join(root, "node@24", "node_modules", "npm", "bin", "npm-cli.js"));
    const corepackCli = fakeCli(path.join(root, "node@24", "node_modules", "corepack", "dist", "corepack.js"));

    expect(resolvePackageManager("corepack", { nodePath, platform: "linux", env: {
      npm_execpath: npmCli,
      npm_config_user_agent: "npm/11.0.0 node/v24.22.1 linux x64",
    } })).toEqual({ executable: nodePath, args: [corepackCli] });
  });

  it("finds Corepack in an explicit Windows npm global prefix", () => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "node runtime", "node.exe");
    const prefix = path.join(root, "separate npm prefix");
    const corepackCli = fakeCli(path.join(prefix, "node_modules", "corepack", "dist", "corepack.js"));

    expect(resolvePackageManager("corepack", { nodePath, platform: "win32", env: {
      npm_config_prefix: prefix,
    } })).toEqual({ executable: nodePath, args: [corepackCli] });
  });

  it("finds Corepack under the standard Windows APPDATA npm prefix", () => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "node runtime", "node.exe");
    const appData = path.join(root, "AppData", "Roaming");
    const corepackCli = fakeCli(path.join(appData, "npm", "node_modules", "corepack", "dist", "corepack.js"));

    expect(resolvePackageManager("corepack", { nodePath, platform: "win32", env: { APPDATA: appData } }))
      .toEqual({ executable: nodePath, args: [corepackCli] });
  });

  it.each([
    ["npm", "node_modules", "npm", "bin", "npm-cli.js"],
    ["npm", "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"],
    ["corepack", "node_modules", "corepack", "dist", "corepack.js"],
    ["corepack", "..", "lib", "node_modules", "corepack", "dist", "corepack.js"],
  ])("finds global %s CLI at its standard Node location", (name, ...segments) => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "node-bin", process.platform === "win32" ? "node.exe" : "node");
    const cli = fakeCli(path.resolve(path.dirname(nodePath), ...segments));

    expect(resolvePackageManager(name, { nodePath, platform: process.platform, env: {} }))
      .toEqual({ executable: nodePath, args: [cli] });
  });

  it("resolves Node JavaScript CLIs from a Windows-style nodePath without shell wrappers", () => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "windows node", "node.exe");
    const cli = fakeCli(path.join(root, "windows node", "node_modules", "corepack", "dist", "corepack.js"));

    expect(resolvePackageManager("corepack", { nodePath, platform: "win32", env: {} }))
      .toEqual({ executable: nodePath, args: [cli] });
  });

  it("keeps paths containing spaces as one argument and reports a missing CLI", () => {
    const root = fixtureRoot();
    const nodePath = path.join(root, "node bin", "node");
    const cli = fakeCli(path.join(root, "global tools", "npm", "bin", "npm-cli.js"));
    const descriptor = resolvePackageManager("npm", { nodePath, env: {
      npm_execpath: cli,
      npm_config_user_agent: "npm/11.0.0 node/v24.0.0",
    } });

    expect(descriptor.args).toEqual([cli]);
    expect(() => resolvePackageManager("corepack", { nodePath, platform: "win32", env: {} }))
      .toThrow(/Could not resolve corepack JavaScript CLI/);
  });
});
