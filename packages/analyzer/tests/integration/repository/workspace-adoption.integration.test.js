/*
 * @scenario-id repoatlas-analyzer-repository-workspace-adoption
 * @targets package:analyzer
 * @scenario proposes custom roots and leaves package names and dependencies as hints only
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: proposes custom roots and leaves package names and dependencies as hints only
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";

import { proposeWorkspaceAdoption } from "@/composition/workspace-adoption.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-adoption-"));
  roots.push(root);
  return root;
}

function writeJson(root, relative, value) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, JSON.stringify(value));
}

it("proposes custom roots and leaves package names and dependencies as hints only", () => {
  const root = fixture();
  writeJson(root, "package.json", { name: "sample", workspaces: ["apps/*", "packages/*"] });
  writeJson(root, "apps/server/package.json", { name: "sample-server", dependencies: { fastify: "^5" } });
  writeJson(root, "apps/client/package.json", { name: "sample-client", dependencies: { react: "^19" } });
  fs.mkdirSync(path.join(root, "apps/client/src"), { recursive: true });
  fs.mkdirSync(path.join(root, "packages/shared"), { recursive: true });
  const result = proposeWorkspaceAdoption({ root });

  expect(result.apiVersion).toBe("repoatlas.workspace-adoption-proposal/v1");
  expect(result.inventory.customRoots.source).toBe("apps/client/src");
  expect(result.suggestedWorkspaces["apps/server"].assignment).toBeNull();
  expect(result.suggestedWorkspaces["apps/server"].hints.profileCandidate).toBeNull();
  expect(result.suggestedWorkspaces["apps/client"].hints.profileCandidate).toBe("react-client");
  expect(result.configCandidate).toBeNull();
});

it("applies explicit role mappings and rejects application profiles that were not declared", () => {
  const root = fixture();
  writeJson(root, "package.json", { workspaces: ["server"] });
  writeJson(root, "server/package.json", { name: "server" });
  expect(() => proposeWorkspaceAdoption({ root, mapping: { server: { kind: "application" } } })).toThrow(/must explicitly declare profile/);
  const result = proposeWorkspaceAdoption({ root, mapping: { server: { kind: "application", profile: "node-server" } } });
  expect(result.suggestedWorkspaces.server.assignment).toEqual({ kind: "application", profile: "node-server" });
  expect(result.tasks.some(({ id }) => id === "assign:server")).toBe(false);
});

it("keeps manifests with unknown package types unresolved and rejects unknown mapped roles", () => {
  const root = fixture();
  writeJson(root, "package.json", { workspaces: ["server"] });
  writeJson(root, "server/package.json", { private: true });
  const result = proposeWorkspaceAdoption({ root });
  expect(result.suggestedWorkspaces.server.assignment).toBeNull();
  expect(result.suggestedWorkspaces.server.hints).toEqual({ packageCandidate: false, profileCandidate: null });
  expect(result.unknownOrUnmanaged).toContainEqual(expect.objectContaining({ root: "server", status: "role-unassigned" }));
  expect(() => proposeWorkspaceAdoption({ root, mapping: { server: { kind: "service" } } })).toThrow(/kind application, package, or unmanaged/);
});

it("reports unregistered manifests and source symlinks without following links or changing source", () => {
  const root = fixture();
  const outside = fixture();
  writeJson(root, "package.json", { workspaces: ["packages/*"] });
  writeJson(root, "packages/known/package.json", { name: "known" });
  writeJson(root, "other/package.json", { name: "other" });
  fs.mkdirSync(path.join(outside, "secret"), { recursive: true });
  fs.writeFileSync(path.join(outside, "secret", "package.json"), JSON.stringify({ name: "outside" }));
  fs.symlinkSync(path.join(outside, "secret"), path.join(root, "linked"), "dir");
  const before = fs.readFileSync(path.join(root, "package.json"), "utf8");

  const result = proposeWorkspaceAdoption({ root });
  expect(result.unknownOrUnmanaged).toContainEqual(expect.objectContaining({ root: "other", status: "outside-workspace-patterns" }));
  expect(result.inventory.candidates.some(({ root: candidate }) => candidate.startsWith("linked"))).toBe(false);
  expect(result.inventory.issues.some(({ code }) => code === "source-symlink")).toBe(true);
  expect(fs.readFileSync(path.join(root, "package.json"), "utf8")).toBe(before);
  expect(fs.existsSync(path.join(root, ".repoatlas"))).toBe(false);
});
