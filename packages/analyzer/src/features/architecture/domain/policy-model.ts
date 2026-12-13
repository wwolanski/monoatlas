import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import type {
  ArchitectureDecisionCatalog, ArchitectureOrigin, ArchitecturePolicyModel, PolicyEffectSelector,
  PolicyModelBoundary, ReferenceArchitecture,
} from "#src/features/architecture/domain/model.types.js";
import { evaluatePolicyEffect, getPolicyEffectProjection } from "#src/features/architecture/domain/policy-contract.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";

export const policyPathIsValid = (path: unknown): path is string => path === "." || typeof path === "string" && path.length > 0 &&
  !path.startsWith("/") && !/^[A-Za-z]:/.test(path) && !path.includes("\\") &&
  !path.split("/").some((part) => !part || part === "." || part === "..");

const boundaryFields = ["path", "kind", "nodeId", "owner", "role", "module", "uiRole", "stateRole", "statePolicy", "presence", "open", "allowFiles", "provenance"] as const;

function boundaryRecord(node: PolicyModelBoundary): PolicyModelBoundary {
  return Object.fromEntries(boundaryFields.filter((key) => node[key] !== undefined)
    .map((key) => [key, structuredClone(node[key])])) as PolicyModelBoundary;
}

function matchesSelector(node: PolicyModelBoundary, selector: PolicyEffectSelector) {
  return Object.entries<readonly string[]>({ ...selector }).every(([field, values]) => field === "role" && values.includes("entrypoint")
    ? node.role === "entrypoint" || node.role === "public-api" || node.nodeId === "feature.public-entry"
    : values.some((value: string) => value === node[field as keyof PolicyEffectSelector]));
}

function mergedProvenance(left: readonly ArchitectureOrigin[] = [], right: readonly ArchitectureOrigin[] = []) {
  const origins = new Map<string, ArchitectureOrigin & { affectedModules?: string[] }>();
  for (const origin of [...left, ...right]) {
    const { affectedModules, ...identity } = origin as ArchitectureOrigin & { affectedModules?: string[] };
    const id = canonicalJson(identity);
    const previous = origins.get(id);
    origins.set(id, { ...origin,
      ...(affectedModules || previous?.affectedModules ? {
        affectedModules: [...new Set([...(previous?.affectedModules ?? []), ...(affectedModules ?? [])])].sort(),
      } : {}),
    });
  }
  return [...origins.values()].sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
}

/** Feature consumers can require the same repository boundary independently. */
function mergeRepositoryBoundary(previous: PolicyModelBoundary, value: PolicyModelBoundary): PolicyModelBoundary | null {
  if (previous.owner !== "repository" || value.owner !== "repository") return null;
  const structure = (node: PolicyModelBoundary) => Object.fromEntries(Object.entries(node)
    .filter(([field]) => field !== "presence" && field !== "provenance"));
  if (canonicalJson(structure(previous)) !== canonicalJson(structure(value))) return null;
  if (previous.presence !== value.presence &&
      ![previous.presence, value.presence].every((presence) => ["required", "optional"].includes(presence ?? ""))) return null;
  return { ...previous,
    presence: [previous.presence, value.presence].includes("required") ? "required" : previous.presence,
    provenance: mergedProvenance(previous.provenance, value.provenance),
  };
}

/** Resolve the full contract before choosing which seed/reference rows to display. */
export function resolvePolicyModel(
  catalog: ArchitectureDecisionCatalog,
  { references = [], nodes }: { references?: readonly ReferenceArchitecture[]; nodes?: ArchitecturePolicyModel["nodes"] } = {},
): ArchitecturePolicyModel {
  const metadata = resolvePolicyEffectMetadata(catalog, references);
  const boundaries = new Map<string, PolicyModelBoundary>();
  for (const reference of references) for (const node of reference.nodes) {
    const value = boundaryRecord(node);
    const previous = boundaries.get(node.path);
    if (previous && canonicalJson(previous) !== canonicalJson(value)) {
      const merged = mergeRepositoryBoundary(previous, value);
      if (!merged) throw new TypeError(`Conflicting policy boundaries at "${node.path}".`);
      boundaries.set(node.path, merged);
      continue;
    }
    boundaries.set(node.path, value);
  }
  const byOwner = new Map<string, PolicyModelBoundary[]>();
  for (const node of boundaries.values()) {
    if (!byOwner.has(node.owner)) byOwner.set(node.owner, []);
    byOwner.get(node.owner)!.push(node);
  }
  const effects = metadata.effects.map((effect) => {
    const definition = catalog.policyEffects.definitions.find(({ id }) => id === effect.definitionId)!;
    const affectedNodes = effect.affects?.length ? [...boundaries.values()].filter((node) =>
      node.owner !== effect.owner && effect.affects!.includes(node.module!) && matchesSelector(node, effect.targets)) : [];
    const ownerNodes = byOwner.get(effect.owner) ?? [];
    const targetNodes = [
      ...(effect.definitionId.includes("backend-") || effect.definitionId.includes("remote-cache-")
        ? ownerNodes.filter((node) => matchesSelector(node, effect.targets)) : ownerNodes),
      ...affectedNodes,
    ];
    const locations = targetNodes.map((node) => {
      const reference = { nodes: byOwner.get(node.owner) ?? [] };
      return {
        path: node.path, nodeId: node.nodeId,
        ...evaluatePolicyEffect(effect, { reference, node, path: node.path }),
      };
    }).sort((a, b) => a.path.localeCompare(b.path));
    return {
      ...effect, label: definition.label, description: definition.description,
      projection: getPolicyEffectProjection(effect.definitionId),
      locations,
    };
  });
  const visible = new Map<string, ArchitecturePolicyModel["nodes"][number]>();
  for (const node of nodes ?? boundaries.values()) {
    if (!policyPathIsValid(node.path) || !["file", "directory"].includes(node.kind)) {
      throw new TypeError("Policy projection entries require normalized repository paths and file/directory kinds.");
    }
    if (visible.has(node.path)) throw new TypeError(`Duplicate policy projection path "${node.path}".`);
    visible.set(node.path, { path: node.path, kind: node.kind });
  }
  for (const node of visible.values()) {
    const parts = node.path.split("/");
    for (let length = parts.length - 1; length > 0; length -= 1) {
      if (visible.get(parts.slice(0, length).join("/"))?.kind === "file") {
        throw new TypeError("Policy projection files cannot contain entries.");
      }
    }
  }
  return {
    apiVersion: "monoatlas.policy-model/v1", status: references.length ? "ready" : "no-profile",
    effects, boundaries: [...boundaries.values()].sort((a, b) => a.path.localeCompare(b.path)),
    nodes: [...visible.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

export function assertPolicyModel(model: ArchitecturePolicyModel): void {
  if (model?.apiVersion !== "monoatlas.policy-model/v1") throw new TypeError("Expected monoatlas.policy-model/v1.");
}
