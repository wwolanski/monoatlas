import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { stringify } from "yaml";

import { authorRepositoryConfiguration, isArchitectureDefaultsConfig, readRepositoryConfiguration } from "#src/features/architecture/index.js";
import { renderConfigurationLayout } from "#src/features/configuration/index.js";
import { loadConfigurationFiles, patchConfigurationFiles } from "#src/features/configuration/node.js";

type Configuration = Record<string, unknown>;

export function readChangePlanConfig<T extends object = Configuration>(root: string): T {
  const { authored, parsed } = loadConfigurationFiles(root);
  return structuredClone((authored ?? parsed) as T);
}

/** Persist a fixture edit in the same file that owns each mounted configuration group. */
export function writeChangePlanConfig(root: string, config: object): void {
  const value = config as Configuration;
  const current = loadConfigurationFiles(root);
  if (isArchitectureDefaultsConfig(current.authored) && isArchitectureDefaultsConfig(config)) {
    for (const { path: file, contents } of patchConfigurationFiles(current, config)) {
      if (contents === null) throw new Error(`Fixture unexpectedly removed ${file}.`);
      const target = path.join(root, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    }
    return;
  }
  const mountedConfig = current.authored ?? current.parsed;
  const mounts = [...current.files].filter(([file, entry]) => file !== ".monoatlas/config.yaml" && entry.keys.length > 0);
  if (mounts.length === 0) {
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), stringify(value));
    return;
  }
  for (const [file, { keys }] of mounts) {
    const fragment = keys.reduce<unknown>((parent, key) => parent && typeof parent === "object" ? (parent as Configuration)[String(key)] : undefined, value);
    if (fragment === undefined) continue;
    const previous = keys.reduce<unknown>((parent, key) => parent && typeof parent === "object" ? (parent as Configuration)[String(key)] : undefined, mountedConfig);
    if (!isDeepStrictEqual(previous, fragment)) fs.writeFileSync(path.join(root, file), stringify(fragment));
  }
}

export function editChangePlanConfig<T extends object = Configuration>(root: string, edit: (config: T) => void): T {
  const config = readChangePlanConfig<T>(root);
  edit(config);
  writeChangePlanConfig(root, config);
  return config;
}

/** Write a legacy v3 contract for tests of its two supported layouts. */
export function writeVersion3ChangeFixture(root: string, layout: "inline" | "split" = "split"): void {
  const { parsed } = loadConfigurationFiles(root);
  const model = readRepositoryConfiguration(parsed);
  fs.rmSync(path.join(root, ".monoatlas/config"), { recursive: true, force: true });
  const v3 = authorRepositoryConfiguration(model);
  const files = layout === "split" ? renderConfigurationLayout(v3) : { ".monoatlas/config.yaml": stringify(v3) };
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
}
