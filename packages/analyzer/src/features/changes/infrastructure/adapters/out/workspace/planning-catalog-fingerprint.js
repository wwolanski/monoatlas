import fs from "node:fs";

import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { contentFingerprint } from "#src/features/changes/infrastructure/adapters/out/repository/change-observation.js";

function readRuleContracts(directory, prefix = "") {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = prefix + entry.name;
      if (entry.isDirectory()) return readRuleContracts(new URL(entry.name + "/", directory), file + "/");
      return /\.(js|json)$/.test(entry.name)
        ? [[file, fs.readFileSync(new URL(entry.name, directory), "utf8")]] : [];
    });
}

export function fingerprintPlanningCatalog({ catalogs, sources, ruleDirectory }) {
  return contentFingerprint(canonicalJson({
    catalogs: catalogs.map((file) => JSON.parse(fs.readFileSync(file, "utf8"))),
    sources: sources.map((file) => fs.readFileSync(file, "utf8")),
    rules: readRuleContracts(ruleDirectory),
  }));
}
