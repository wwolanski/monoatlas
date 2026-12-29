import { expandArchitectureDefaults } from "#src/features/architecture/domain/architecture-defaults.js";
import type { AuthoredRepositoryConfigV4, ArchitectureAliasFact, ResolvedArchitectureChoice } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";

interface RepeatedArchitectureChoice {
  readonly local: ResolvedArchitectureChoice;
  readonly inherited: ResolvedArchitectureChoice;
}

interface ArchitectureAliasFinding {
  readonly line: number;
  readonly column: number;
  readonly values: { readonly anchor: string; readonly declaration: string };
  readonly evidence: { readonly declaration: readonly string[]; readonly anchorDeclaration: readonly string[] };
}


const belongsToArchitecture = (keys: readonly string[]) => {
  if (keys[0] === "defaults") return keys.length > 1;
  if (!["applications", "packages"].includes(keys[0]) || keys[2] !== "architecture") return false;
  const [scope, choice, key] = keys.slice(3);
  if (scope === "extensions" && choice === "http" && key === "routes") return false;
  return scope === undefined || ["extensions", "decisions", "features", "modules", "featureDefaults", "moduleDefaults"].includes(scope);
};

export function evaluateArchitectureAliases(facts: readonly ArchitectureAliasFact[]): ArchitectureAliasFinding[] {
  return facts.filter(({ keys, anchorKeys }) => belongsToArchitecture(keys) && belongsToArchitecture(anchorKeys)).map((fact) => ({
    line: fact.line, column: fact.column,
    values: { anchor: fact.anchor, declaration: fact.keys.join(".") },
    evidence: { declaration: fact.keys, anchorDeclaration: fact.anchorKeys },
  }));
}

function choices(config: NonNullable<ReturnType<typeof expandArchitectureDefaults>["provenance"]>) {
  return [...Object.values(config.applications), ...Object.values(config.packages)].flatMap((owner) =>
    [...owner.choices, ...(owner.template ?? []), ...Object.values(owner.units).flat()]);
}

function remove(config: AuthoredRepositoryConfigV4, keys: readonly string[]) {
  const copy = structuredClone(config);
  let parent: unknown = copy;
  for (const key of keys.slice(0, -1)) {
    if (typeof parent !== "object" || parent === null || !Object.hasOwn(parent, key)) return copy;
    parent = (parent as Record<string, unknown>)[key];
  }
  if (typeof parent === "object" && parent !== null) Reflect.deleteProperty(parent, keys[keys.length - 1]);
  return copy;
}

export function evaluateRepeatedArchitectureChoices(config: AuthoredRepositoryConfigV4, hasPosition: (keys: readonly string[]) => boolean): RepeatedArchitectureChoice[] {
  const baseline = expandArchitectureDefaults(config);
  if (!baseline.expanded) return [];
  const original = canonicalJson(baseline.expanded);
  const known = choices(baseline.provenance);
  const repetitions: RepeatedArchitectureChoice[] = [];
  for (const local of known) {
    if (!local.source || local.source.level === "profile" || local.source.level === "preset") continue;
    if (canonicalJson(local.source.keys) !== canonicalJson(local.editKeys) || !hasPosition(local.editKeys)) continue;
    const candidate = expandArchitectureDefaults(remove(config, local.editKeys));
    if (!candidate.expanded || canonicalJson(candidate.expanded) !== original) continue;
    const inherited = choices(candidate.provenance).find((entry) => canonicalJson(entry.editKeys) === canonicalJson(local.editKeys));
    if (inherited?.source) repetitions.push({ local, inherited });
  }
  return repetitions;
}
