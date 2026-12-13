import { features } from "./analyzer-layers.js";
import { featureEntries } from "./feature-entries.js";

const src = "packages/analyzer/src/";
const featureDir = src + "features/";
const eslintConfig = src + "public/eslint-config";
const eslintBridge = featureDir + "analysis/eslint-config";

// Reviewed computed loads cross into a configured workspace or an installed
// provider. Match both the adapter and the expression, never a directory.
const externalLoads = {
  "analysis/infrastructure/extensions/load-extension": ["import(moduleUrl.href)"],
  "analysis/infrastructure/eslint/oxlint-plugin": ["import(pathToFileURL(location).href)"],
  "analysis/infrastructure/eslint/workspace-client-lint-worker": ["import(pathToFileURL(filename).href)"],
  "analysis/infrastructure/eslint/controlled-boundaries": [
    'require(path.join(providerRoot, "Rules/Dependencies.js"))',
    'require(path.join(providerRoot, "Rules/Support/DependencyRule.js"))',
    'require(path.join(providerRoot, "Elements/Elements.js"))',
  ],
};

function stripExtension(file) {
  return file.replace(/(?:\.d)?\.[jt]s$/, "");
}

function consumer(file, from) {
  return from.layer === "public" ? stripExtension(file.slice(src.length)) : from.layer + "/" + (from.adapterGroup ?? from.owner);
}

export function featureContracts({ files, read, resolve, location, report }) {
  // Follow every selected binding to its declaration. A conditional alias has
  // to satisfy the owner and direction checks on every target.
  function definitions(file, name, seen = new Set()) {
    if (file.endsWith(".json")) return name === "default" ? [file] : [];
    const key = file + ":" + name;
    if (seen.has(key)) return [];
    const source = read(file);
    const binding = source.exports.get(name);
    if (!binding || source.duplicates.has(name)) return [];
    if (binding.defined) return [file];
    if (!binding.specifier || binding.name === "*") return [];
    // External ESLint classes are owned by the assembled analysis plugin.
    if (stripExtension(file) === featureDir + "analysis/composition/operations/eslint-plugin" &&
        binding.specifier === "eslint" && ["ESLint", "Linter", "RuleTester"].includes(binding.name)) return [file];
    const targets = resolve(file, binding.specifier, binding.typeOnly);
    if (!targets.length || targets.some((target) => !target)) return [];
    const chain = new Set(seen).add(key);
    const branches = targets.map((target) => definitions(target, binding.name, chain));
    return branches.every((branch) => branch.length) ? branches.flat() : [];
  }

  // Other features can call an assembled operation through its declared entry.
  // This marker is never assigned to a direct composition import.
  function entryDefinition(file) {
    const target = location(file);
    if (target?.layer === "composition" && file.startsWith(featureDir + target.owner + "/composition/operations/")) {
      return { ...target, publicOperation: true };
    }
    return target;
  }

  // Loading one value also evaluates the other runtime re-exports. Cache
  // resolved locations by entry so repeated users need no second graph walk.
  const runtimeLayers = new Map();
  function runtimeTargets(file) {
    if (!runtimeLayers.has(file)) {
      const targets = new Set();
      for (const [name, binding] of read(file).exports) {
        if (binding.typeOnly) continue;
        for (const target of definitions(file, name)) targets.add(target);
      }
      runtimeLayers.set(file, [...targets].map(entryDefinition).filter(Boolean));
    }
    return runtimeLayers.get(file);
  }

  function inventory() {
    for (const owner of features) {
      if (!Object.hasOwn(featureEntries, owner + "/index")) {
        report("analyzer-owner-placement", featureDir + owner + "/index.ts", "Declare the feature root and its consumers in the owner matrix.");
      }
    }
    for (const [entry, contract] of Object.entries(featureEntries)) {
      const [owner, name] = entry.split("/");
      const stem = featureDir + entry;
      const candidates = [stem + ".ts", stem + ".js"].filter((file) => files.has(file));
      const file = candidates[0] ?? stem + ".ts";
      const root = name === "index";
      if (!features.has(owner) || !["node", "browser"].includes(contract.environment) || !Array.isArray(contract.consumers)) {
        report("analyzer-owner-placement", file, "Declare a valid owner, environment and consumers for this entry.");
      }
      if (candidates.length > 1) report("analyzer-owner-placement", file, "Duplicate feature entry. Keep one JS or TS source.");
      if (!candidates.length) {
        report(root ? "feature-root" : "analyzer-owner-placement", file, root
          ? "Missing feature root. Add index.ts with named exports from this feature."
          : "Orphan entry declaration. Add the named entry or remove its declaration.");
        continue;
      }
      const source = read(file);
      const exported = [...source.exports.keys()];
      const usable = source.thinFacade && exported.length && exported.every((symbol) => {
        if (symbol === "default" || symbol === "*") return false;
        const targets = definitions(file, symbol);
        return targets.length && targets.every((target) => location(target)?.owner === owner && !location(target).entry && location(target).layer !== "infrastructure");
      });
      if (!usable) report(root ? "feature-root" : "thin-facades", file,
        "Feature entry needs resolvable named exports from its owner. Check missing, foreign, ambiguous or circular re-exports.");
    }
  }

  function inspect(file, from) {
    const source = read(file);
    const loads = [...(externalLoads[stripExtension(file.slice(featureDir.length))] ?? [])];
    for (const call of source.computed) {
      const index = loads.indexOf(call);
      if (index >= 0) loads.splice(index, 1);
      else report("feature-entry-imports", file, "Computed module load needs ownership review. Use a literal module address.");
    }
    if (!from.entry && from.layer !== "public") return;
    if (!source.thinFacade || (source.exports.has("default") && stripExtension(file) !== eslintConfig)) {
      report("thin-facades", file, "Public modules must be thin re-export facades. Select explicit named exports from the owner.");
    }
  }

  function edge(file, from, target, to, names, typeOnlyEdge) {
    if (to.layer === "public") {
      if (from.layer === "public") report("facade-to-facade", file, "Public facades cannot depend on other public facades. Re-export a feature entry.");
      else report("internal-facade-imports", file, "Analyzer internals cannot import public facades. Import the owning module or feature entry.");
      return [];
    }
    if (!to.entry) {
      if (from.owner !== to.owner) report("feature-entry-imports", file, "Use a declared entry of " + to.owner + " instead of its implementation " + target + ".");
      if (from.entry) {
        if (names.some(({ name }) => name === "default") && stripExtension(file) !== eslintBridge && !target.endsWith(".json")) {
          report("thin-facades", file, "Re-export named definitions only. The default bridge belongs to analysis/eslint-config.");
        }
        return [];
      }
      return [to];
    }
    if (from.entry) {
      report("facade-to-facade", file, "Feature entries cannot depend on other feature entries. Re-export the defining module.");
      return [];
    }
    if (from.owner === to.owner) {
      report("own-feature-entry", file, "Import the defining module directly instead of your own entry " + to.entry + ".");
      return [];
    }
    const caller = consumer(file, from);
    if (!featureEntries[to.entry].consumers?.includes(caller)) {
      report("feature-entry-audience", file, caller + " is outside the declared audience of " + to.entry + ". Use an allowed contract or inject a port.");
    }
    const layers = typeOnlyEdge ? [] : [...runtimeTargets(target)];
    if (!names.length) report("feature-entry-imports", file, "Name the feature exports being consumed from " + to.entry + ".");
    for (const { name, typeOnly } of names) {
      const targets = name === "default" || name === "*" ? [] : definitions(target, name);
      if (!targets.length || targets.some((definition) => location(definition)?.owner !== to.owner)) {
        report("feature-entry-imports", file, "Cannot verify ownership of " + name + " from " + to.entry + ". Use an unambiguous named export.");
      } else if (!typeOnly && read(target).exports.get(name).typeOnly) {
        report("feature-entry-imports", file, "Use a type-only reference to " + name + " from " + to.entry + ".");
      } else if (typeOnly) {
        layers.push(...targets.map(entryDefinition));
      }
    }
    return layers;
  }
  return { inventory, inspect, edge };
}
