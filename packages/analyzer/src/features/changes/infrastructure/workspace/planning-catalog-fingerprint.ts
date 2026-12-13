import fs from "node:fs";

import { canonicalJson } from "#src/features/architecture/primitives.js";
import { contentFingerprint } from "#src/features/changes/infrastructure/repository/change-observation.js";

// Source-mode tests run mixed JS/TS. Installed plans must read the emitted
// implementation directly, even when a checkout exists next to the package.
const sourceMode = new URL("../../../../", import.meta.url).pathname.endsWith("/src/");

function readImplementation(file: URL) {
  if (!sourceMode) return fs.readFileSync(file, "utf8");
  const typed = new URL(file);
  typed.pathname = typed.pathname.replace(/\.(m?)js$/, ".$1ts");
  if (!fs.existsSync(typed)) return fs.readFileSync(file, "utf8");
  if (fs.existsSync(file)) throw new TypeError(`Multiple planning catalog sources for ${file.href}`);
  return fs.readFileSync(typed, "utf8");
}

function readRuleContracts(directory: URL, prefix = ""): string[][] {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    .flatMap((entry) => {
      const file = prefix + entry.name;
      if (entry.isDirectory()) return readRuleContracts(new URL(entry.name + "/", directory), file + "/");
      const implementation = /\.(?:m?js|json)$/.test(entry.name) ||
        sourceMode && /\.m?ts$/.test(entry.name) && !/\.d\.m?ts$/.test(entry.name);
      return implementation
        ? [[file, fs.readFileSync(new URL(entry.name, directory), "utf8")]] : [];
    });
}

export function fingerprintPlanningCatalog({ catalogs, sources, ruleDirectory }: { catalogs: readonly URL[], sources: readonly URL[], ruleDirectory: URL }): string {
  return contentFingerprint(canonicalJson({
    catalogs: catalogs.map((file): unknown => JSON.parse(fs.readFileSync(file, "utf8"))),
    sources: sources.map(readImplementation),
    rules: readRuleContracts(ruleDirectory),
  }));
}
