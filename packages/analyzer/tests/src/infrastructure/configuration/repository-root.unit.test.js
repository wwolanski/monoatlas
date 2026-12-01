import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";


import { loadConfig } from "#src/infrastructure/configuration/load-config.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { ensureCustomRulesScaffold } from "#src/infrastructure/workspace/scaffold.js";
import { materializeRepositoryConfig } from "@repoatlas/analyzer/config";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-root-"));
  roots.push(root);
  return root;
}

describe("repository root resolution", () => {
  it("uses the Git root when a command starts in a nested package", () => {
    const root = createRoot();
    const nested = path.join(root, "client");
    fs.mkdirSync(path.join(root, ".git"));
    fs.mkdirSync(nested);

    expect(resolveRepositoryRoot(nested)).toBe(root);
    expect(ensureCustomRulesScaffold(nested).directory).toBe(
      path.join(root, ".repoatlas"),
    );
    expect(fs.existsSync(path.join(nested, ".repoatlas"))).toBe(false);
  });

  it("uses an existing .repoatlas root outside a Git repository", () => {
    const root = createRoot();
    const nested = path.join(root, "client");
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(materializeRepositoryConfig()));
    fs.mkdirSync(nested);

    expect(resolveRepositoryRoot(nested)).toBe(root);
    expect(loadConfig(nested).root).toBe(root);
  });
});

