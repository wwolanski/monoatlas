/*
 * @scenario-id monoatlas-analyzer-configuration-layout
 * @targets package:analyzer
 * @scenario previews and safely migrates configuration layout while preserving authored files
 * @flow Create a temporary repository with fragmented configuration → inspect the layout → preview and apply migration → verify resulting files and rejection cases.
 * @expect Safe migrations preserve configuration and write only the required files; collisions and YAML anchors block writes.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { test } from "vitest";

import { renderConfigurationLayout } from "#src/features/configuration/domain/configuration-layout.js";
import { inspectConfigurationLayoutWith, migrateConfigurationLayoutWith } from "#src/features/configuration/infrastructure/files/configuration-layout.js";
import { loadConfigurationFiles, readConfigurationFiles } from "#src/features/configuration/node.js";

test("previews and safely migrates a partially fragmented configuration", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-"));
  try {
    fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "version: 1\ntooling:\n  # retained\n  enabled: true\napplications: !include config/apps.yaml\n");
    fs.writeFileSync(path.join(root, ".monoatlas/config/apps.yaml"), "{}\n");
    const before = loadConfigurationFiles(root).parsed;
    assert.equal(inspectConfigurationLayoutWith(loadConfigurationFiles, root).ok, false);
    const preview = migrateConfigurationLayoutWith(loadConfigurationFiles, root);
    assert.equal(preview.applied, false);
    assert.deepEqual(preview.writes.map(({ path: file }) => file), [".monoatlas/config/tooling.yaml", ".monoatlas/config.yaml"]);
    assert.equal(fs.existsSync(path.join(root, ".monoatlas/config/tooling.yaml")), false);
    assert.equal(migrateConfigurationLayoutWith(loadConfigurationFiles, root, true).applied, true);
    assert.deepEqual(loadConfigurationFiles(root).parsed, before);
    assert.match(fs.readFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), "utf8"), /retained/);
    assert.equal(inspectConfigurationLayoutWith(loadConfigurationFiles, root).ok, true);
    assert.deepEqual(migrateConfigurationLayoutWith(loadConfigurationFiles, root).writes, []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("rejects collisions and anchors without writing", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-"));
  try {
    fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
    const index = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(index, "tooling: { enabled: true }\n");
    fs.writeFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), "other: data\n");
    assert.throws(() => migrateConfigurationLayoutWith(loadConfigurationFiles, root, true), /already exists/);
    assert.equal(fs.readFileSync(index, "utf8"), "tooling: { enabled: true }\n");
    fs.writeFileSync(index, "tooling: &settings { enabled: true }\nother: *settings\n");
    assert.throws(() => migrateConfigurationLayoutWith(loadConfigurationFiles, root, true), /anchors and aliases/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test("rendered groups round trip and nested existing includes remain intact", () => {
  const model = { version: 1, tooling: { enabled: true }, applications: { app: { root: "app" } }, other: [1, 2] };
  const generated = renderConfigurationLayout(model);
  assert.deepEqual(readConfigurationFiles((file) => generated[file]).parsed, model);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-"));
  try {
    fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
    const index = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(index, "tooling:\n  nested: !include config/nested.yaml\n");
    fs.chmodSync(index, 0o640);
    fs.writeFileSync(path.join(root, ".monoatlas/config/nested.yaml"), "enabled: true\n");
    const before = loadConfigurationFiles(root).parsed;
    migrateConfigurationLayoutWith(loadConfigurationFiles, root, true);
    assert.deepEqual(loadConfigurationFiles(root).parsed, before);
    assert.match(fs.readFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), "utf8"), /!include config\/nested.yaml/);
    assert.equal(fs.statSync(index).mode & 0o777, 0o640);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("refuses a symlinked destination directory before preview or writes", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-layout-"));
  try {
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "tooling: {}\n");
    fs.symlinkSync(root, path.join(root, ".monoatlas/config"), "dir");
    assert.throws(() => migrateConfigurationLayoutWith(loadConfigurationFiles, root), /real directory/);
    assert.equal(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"), "tooling: {}\n");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
