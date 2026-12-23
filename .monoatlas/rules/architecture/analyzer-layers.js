import { featureEntries } from "./feature-entries.js";

// Peer dependencies double as the inventory of declared layer owners.
// Outbound adapters can have their own narrower dependency list within a feature.
const analyzerOwnerDependencies = {
  domain: {
    analysis: ["architecture", "diagnostics", "inspection", "repository", "rules"], architecture: [], changes: ["architecture"],
    configuration: ["architecture", "rules"], diagnostics: [], inspection: ["architecture"],
    repository: ["architecture"], rules: ["architecture", "configuration"], seed: ["architecture"], testing: ["architecture"],
  },
  application: { analysis: [], changes: [], inspection: [], repository: [], seed: [], testing: [] },
  infrastructure: {
    configuration: ["repository"],
    "analysis/checks": ["analysis/json", "repository"],
    "analysis/eslint": ["analysis/json", "analysis/extensions", "configuration", "repository"],
    "analysis/extensions": ["analysis/json", "configuration", "repository"],
    "analysis/json": [],
    "analysis/knip": ["analysis/json", "repository"],
    "analysis/operation-contracts": ["repository"],
    "analysis/repository": [],
    "analysis/typescript": ["analysis/json", "repository"],
    "changes/repository": ["configuration", "repository"],
    "changes/workspace": ["changes/repository", "configuration", "repository", "seed/generation"],
    inspection: ["configuration", "repository"],
    repository: [],
    "seed/generation": [],
    "seed/workspace": ["configuration", "repository", "seed/generation"],
    "testing/evidence": ["testing/runner"],
    "testing/repository": ["repository"],
    "testing/runner": [],
  },
};

const layers = {
  domain: Object.keys(analyzerOwnerDependencies.domain),
  application: Object.keys(analyzerOwnerDependencies.application),
  infrastructure: Object.keys(analyzerOwnerDependencies.infrastructure).map((group) => group.split("/")[0]),
  composition: ["analysis", "architecture", "changes", "configuration", "inspection", "repository", "rules", "seed", "testing"],
};
export const features = new Set(Object.values(layers).flat());

/** One parser for source inventory, placement checks and dependency edges. */
export function analyzerLocation(relative, isDirectory = false) {
  const [root, feature, layer, ...tail] = relative.split("/");
  if (!isDirectory && /^index\.[jt]s$/.test(relative)) return { layer: "public", owner: "public" };
  if (root === "public" && (feature || isDirectory)) return { layer: "public", owner: "public" };
  if (relative === "features" && isDirectory) return {};
  if (root !== "features" || !features.has(feature) || (!layer && !isDirectory)) {
    return { error: `Analyzer source path ${relative} has no declared feature owner. Place it under features/<declared-feature>/<layer> or public.` };
  }
  if (!layer) return { owner: feature };
  if (!isDirectory && !tail.length && /\.[jt]s$/.test(layer)) {
    const entry = feature + "/" + layer.slice(0, -3);
    if (!Object.hasOwn(featureEntries, entry)) {
      return { error: `Undeclared feature entry ${relative}. Declare its environment and consumers or place it inside its owning layer.` };
    }
    return { layer: "entry", owner: feature, entry };
  }
  if (!Object.hasOwn(layers, layer) || !layers[layer].includes(feature) || (!tail.length && !isDirectory)) {
    return { error: `Analyzer path ${relative} has no declared feature and layer. Use a declared feature's domain, application, infrastructure or composition layer.` };
  }
  const location = { layer, owner: feature };
  if (!tail.length) return location;
  const [area, direction, group] = tail;
  if (layer === "application" && area === "ports") {
    if (!direction && isDirectory) return location;
    if (!["in", "out"].includes(direction) || (!group && !isDirectory)) {
      return { error: `Application ports in ${relative} need a ports/in or ports/out direction and a module path.` };
    }
    return { ...location, portDirection: direction };
  }
  if (layer !== "infrastructure") return location;
  // Technical modules and adapters in the same group share its exact peer policy.
  // Reserve adapters/{in,out} for implementations of application ports.
  if (area !== "adapters") {
    const direct = (feature === "repository" && area === "observation") || (feature === "configuration" && area === "files");
    const adapterGroup = direct ? feature : feature + "/" + area;
    if (Object.hasOwn(analyzerOwnerDependencies.infrastructure, adapterGroup) && (direction || isDirectory)) {
      return { ...location, adapterGroup, adapterDirection: "out" };
    }
  }
  if (area === "adapters" && !direction && isDirectory) return location;
  if (area !== "adapters" || !["in", "out"].includes(direction) || (!group && !isDirectory)) {
    return { error: `Infrastructure path ${relative} must be under adapters/in or adapters/out with a module path, or in a declared technical group.` };
  }
  if (direction === "in" || !group) return { ...location, adapterDirection: direction };
  const groups = analyzerOwnerDependencies.infrastructure;
  const direct = Object.hasOwn(groups, feature);
  const adapterGroup = direct ? feature : `${feature}/${group}`;
  if (!Object.hasOwn(groups, adapterGroup) || (!direct && !isDirectory && tail.length === 3)) {
    return { error: `Infrastructure adapter group ${adapterGroup} is not declared for feature ${feature}.` };
  }
  return { ...location, adapterDirection: direction, adapterGroup };
}

export function allowsAnalyzerPeer(from, to) {
  if (from.layer !== to.layer || !Object.hasOwn(analyzerOwnerDependencies, from.layer)) return true;
  if (from.adapterDirection !== to.adapterDirection) return true; // Direction is checked by SELF-008.
  const source = from.adapterGroup ?? from.owner;
  const target = to.adapterGroup ?? to.owner;
  if (source === target) return true;
  if (from.adapterDirection === "in") return false;
  const peers = analyzerOwnerDependencies[from.layer];
  return Object.hasOwn(peers, source) && peers[source].includes(target);
}
