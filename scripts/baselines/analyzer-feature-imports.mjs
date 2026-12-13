// Run against a checkout or archive of bd101972. Emit one record per original
// import site, even when several statements merged into one named import.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { featureEntries } from "../../.monoatlas/rules/architecture/feature-entries.js";
import { parseSource } from "../../.monoatlas/rules/architecture/source-bindings.js";

const current = fileURLToPath(new URL("../../packages/analyzer/src/features/", import.meta.url));
if (!process.argv[2]) throw new Error("Provide the original repository root at bd101972.");
const original = path.resolve(process.argv[2], "packages/analyzer/src/features");
const test = "tests/integration/analyzer-entries.integration.test.js";
const sites = [];

for (const file of fs.readdirSync(original, { recursive: true }).sort()) {
  if (!/\.m?[jt]s$/.test(file)) continue;
  const importer = file.replaceAll(path.sep, "/");
  const owner = importer.split("/")[0];
  const before = parseSource(path.join(original, file));
  const candidates = [file, file.replace(/\.(m?)js$/, ".$1ts")];
  const replacement = candidates.find((candidate) => fs.existsSync(path.join(current, candidate)));
  const after = replacement ? parseSource(path.join(current, replacement)).imports : [];
  for (const edge of before.imports) {
    if (!edge.specifier.startsWith("#src/features/")) continue;
    const target = edge.specifier.slice("#src/features/".length);
    const [feature, layer] = target.split("/");
    if (owner === feature) continue;
    const symbols = edge.names.map(({ name }) => {
      if (name !== "default") return name;
      return path.basename(target, ".json").replace(/-(.)/g, (_, letter) => letter.toUpperCase());
    });
    const match = after.find(({ specifier, names }) => specifier.startsWith(`#src/features/${feature}/`) &&
      symbols.every((symbol) => names.some(({ name }) => symbol === name)));
    const entry = match?.specifier.slice("#src/features/".length, -3);
    const contract = featureEntries[entry];
    if (!contract) throw new Error(`Unmapped import in ${importer} from ${target} (${symbols.join(", ")})`);
    sites.push({
      importer, target, layer, symbols, usage: edge.typeOnly ? "type" : edge.dynamic ? "lazy" : "runtime",
      entry, environment: contract.environment, test,
    });
  }
}
if (sites.length !== 769) throw new Error(`Expected the 769 baseline sites at bd101972, found ${sites.length}.`);
process.stdout.write(JSON.stringify({ revision: "bd101972", sites }, null, 2) + "\n");
