import fs from "node:fs";
import path from "node:path";

/** Read the generated seed configuration through the analyzer's include-aware loader. */
export function loadSeedConfiguration(analyzer, root) {
  return analyzer.readRepositoryConfig(root);
}

/** Return the persisted contract when present, otherwise the parsed configuration. */
function authoredSeedConfiguration(configuration) {
  return configuration.authored ?? configuration.parsed;
}

/** Apply an acceptance mutation while keeping each configuration fragment in its original file. */
export function updateSeedConfiguration(analyzer, root, mutate) {
  const configuration = loadSeedConfiguration(analyzer, root);
  const target = structuredClone(authoredSeedConfiguration(configuration));
  mutate(target);
  writeSeedConfiguration(root, configuration, target);
  return target;
}

export function writeSeedConfiguration(root, configuration, target = authoredSeedConfiguration(configuration)) {
  const mounts = configuration.configurationMounts ?? [];
  const fragments = mounts.filter(({ keys }) => keys.length > 0);
  if (fragments.length === 0) {
    const filename = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(filename, `${JSON.stringify(target, null, 2)}\n`);
    return;
  }
  for (const { file: relative, keys } of fragments) {
    let value = target;
    for (const key of keys) value = value?.[key];
    if (value === undefined) continue;
    const filename = path.join(root, relative);
    const contents = `${JSON.stringify(value, null, 2)}\n`;
    if (fs.readFileSync(filename, "utf8") !== contents) fs.writeFileSync(filename, contents);
  }
}
