import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";


import { loadConfig } from "#src/features/configuration/infrastructure/adapters/out/load-config.js";
import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
import { ensureCustomRulesScaffold } from "#src/features/seed/infrastructure/adapters/out/workspace/scaffold.js";
import { materializeRepositoryConfig } from "@monoatlas/analyzer/config";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-root-"));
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
      path.join(root, ".monoatlas"),
    );
    expect(fs.existsSync(path.join(nested, ".monoatlas"))).toBe(false);
  });

  it("uses an existing .monoatlas root outside a Git repository", () => {
    const root = createRoot();
    const nested = path.join(root, "client");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(materializeRepositoryConfig()));
    fs.mkdirSync(nested);

    expect(resolveRepositoryRoot(nested)).toBe(root);
    expect(loadConfig(nested).root).toBe(root);
  });
});

