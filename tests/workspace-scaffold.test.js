import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config/load-config.js";
import {
  CUSTOM_RULES_DIR,
  ensureCustomRulesScaffold,
  loadWorkspaceCustomization,
} from "../src/workspace/workspace.js";

describe("repository custom-rules scaffold", () => {
  it("creates documented defaults without overwriting repository files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-scaffold-"));
    const first = ensureCustomRulesScaffold(root);
    expect(first.created.sort()).toEqual([
      "README.md",
      "config.yaml",
      "index.js",
    ]);
    const entry = path.join(root, CUSTOM_RULES_DIR, "index.js");
    fs.writeFileSync(entry, "export default { name: 'kept' };\n");

    const second = ensureCustomRulesScaffold(root);
    expect(second.created).toEqual([]);
    expect(fs.readFileSync(entry, "utf8")).toContain("kept");

    const loaded = await loadWorkspaceCustomization(root);
    expect(loaded.extension.name).toBe("kept");
    expect(loaded.configPath).toBe(
      path.join(root, CUSTOM_RULES_DIR, "config.yaml"),
    );
    expect(loadConfig(root).rules).toEqual({});
  });
});
