import { catalog } from "#src/features/architecture/domain/catalog-data.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { packageFeaturePolicy, packageFeatureRoot } from "#src/features/architecture/domain/package-layers.js";
import type { Extension, PortableArchitecture, PortableScope } from "#src/features/architecture/domain/portable-architecture.types.js";
import { createReferenceArchitecture, normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import type { RepositoryModel, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { uiPresentationDecisionIssue, uiPresentationDecisionSchemas } from "#src/features/architecture/domain/ui-presentation-policy.js";
import type { UiDecisionSelections, UiDecisionValue, UiPortableArchitecture } from "#src/features/architecture/domain/ui-presentation-policy.types.js";

const extensions = ["backend-integration", "client-state", "server-cache", "ui-state", "workflow-state", "ui", "react"] as const;
export { extensions as portableExtensions };
const choices = Object.entries(catalog.decisions).filter(([, choice]) => extensions.some((id) => id === choice.module));
export const portableArchitectureSchema = {
  type: "object", additionalProperties: false, required: ["extensions", "decisions", "sourceRoots"],
  properties: {
    extensions: { type: "object", required: extensions, additionalProperties: false,
      properties: Object.fromEntries(extensions.map((id) => [id, { type: "boolean" }])) },
    decisions: { type: "object", additionalProperties: false,
      properties: { ...Object.fromEntries<{ enum: string[] }>(choices.map(([id, choice]) => [id, { enum: Object.keys(choice.options) }])),
        "ui-style-integrity": uiPresentationDecisionSchemas["ui-style-integrity"], "ui-dom-contracts": uiPresentationDecisionSchemas["ui-dom-contracts"],
        "ui-presentation-policy": uiPresentationDecisionSchemas["ui-presentation-policy"], "ui-host-preferences": uiPresentationDecisionSchemas["ui-host-preferences"] } },
    assets: { type: "string", pattern: "^[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*$" },
    sourceRoots: { type: "array", uniqueItems: true, items: { type: "string", pattern: "^[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*$" } },
  },
};

function activeDecision(id: string, module: string, enabled: PortableArchitecture["extensions"]): boolean {
  return enabled[module as Extension] && (enabled.react || !["ui-hooks", "ui-local-state"].includes(id));
}

/** Proposals only. Never complete persisted choices during validation. */
export function createPortableArchitecture(
  enabled: Partial<PortableArchitecture["extensions"]>, decisions?: Record<string, string>, sourceRoots?: readonly string[],
): PortableArchitecture;
export function createPortableArchitecture(
  enabled: Partial<PortableArchitecture["extensions"]>, decisions: UiDecisionSelections, sourceRoots?: readonly string[],
): UiPortableArchitecture;
export function createPortableArchitecture(
  enabled: Partial<PortableArchitecture["extensions"]>, decisions: Readonly<Record<string, UiDecisionValue>> = {}, sourceRoots: readonly string[] = [],
): PortableArchitecture | UiPortableArchitecture {
  const values = Object.fromEntries(extensions.map((id) => [id, enabled[id] ?? false])) as PortableArchitecture["extensions"];
  const active = choices.filter(([id, choice]) => activeDecision(id, choice.module, values));
  const proposal: Record<string, string> = { ...catalog.blueprints["feature-layered"].decisions,
    ...(!values.react ? { "ui-state-engine": "custom", "ui-state-binding": "direct" } : {}),
    ...(sourceRoots.length ? { "workflow-engine": "xstate" } : {}) };
  const selected: Record<string, UiDecisionValue> = Object.fromEntries(active.map(([id]) => [id, decisions[id] ?? proposal[id]]));
  for (const id of Object.keys(uiPresentationDecisionSchemas)) {
    if (id !== "typed-switch-exhaustiveness" && Object.hasOwn(decisions, id)) selected[id] = decisions[id];
  }
  return { extensions: values, sourceRoots, decisions: selected };

}

function selections(portable: PortableArchitecture) {
  const flags = Object.fromEntries(Object.entries(portable.extensions).filter(([id]) => Object.hasOwn(catalog.extensions, id)));
  return { extensions: { ...flags, "global-styles": false }, decisions: portable.decisions };
}

export function portableArchitectureIssue(portable: PortableArchitecture, profile: "package" | "node-server", layout: string): string | null {
  const issue = validateDeclarations(portableArchitectureSchema, portable)[0];
  if (issue) return issue.field + ": " + issue.message;
  const { extensions: enabled, decisions, sourceRoots } = portable;
  for (const [id, value] of Object.entries(decisions)) {
    if (!Object.hasOwn(uiPresentationDecisionSchemas, id)) continue;
    if (value !== null && !enabled.ui) return `${id} requires portable UI.`;
    const semantic = uiPresentationDecisionIssue(id, value);
    if (semantic) return `${id}: ${semantic}`;
  }
  const flat = layout === "flat" || layout === "auto";
  if (flat && portable.assets) return "Declare a layered module before assigning its static asset tree.";
  if (flat !== Boolean(sourceRoots.length)) return flat
    ? "Declare the package-relative sourceRoots of the selected library." : "Layered modules already own their sources. Set sourceRoots to [].";
  if (sourceRoots.some((left) => sourceRoots.some((right) => right.startsWith(left + "/")))) return "Use disjoint sourceRoots.";
  for (const id of extensions.filter((key) => enabled[key])) {
    if (profile === "node-server" && id !== "workflow-state" && id !== "backend-integration") return id + " is unavailable in server modules.";
    if (flat && id !== "workflow-state" && id !== "react") return id + " requires declared layers.";
  }
  if (flat && enabled["workflow-state"] && decisions["workflow-engine"] !== "xstate") return "Select XState or declare a workflow application layer.";
  if (enabled["ui-state"] && !enabled.ui) return "ui-state requires a UI role.";
  if (enabled.react && !flat && !enabled.ui) return "React requires a UI role in a layered module.";
  if (!enabled.react && (decisions["ui-state-engine"] === "react" || decisions["state-binding"] === "hooks" ||
      decisions["ui-state-binding"] === "hooks")) return "Select React for React bindings or use a direct binding.";
  for (const [id, choice] of choices) {
    const active = activeDecision(id, choice.module, enabled);
    if (active !== Object.hasOwn(decisions, id)) {
      return active ? "Declare " + id + " for " + choice.module + "." : "Remove inactive decision " + id + ".";
    }
  }
  try {
    normalizeArchitecture(selections(portable));
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid portable architecture.";
  }
  return null;
}

/** Nodes owned by enabled portable extensions; generic host layers are excluded. */
export function portableScopeNodes<T extends { module?: string | null }>(scope: {
  portable?: { extensions: Readonly<Record<string, boolean>> } | null;
  reference: { nodes: readonly T[] } | null;
}): readonly T[] {
  const enabledModules = new Set(Object.entries(scope.portable?.extensions ?? {})
    .filter(([, enabled]) => enabled).map(([module]) => module));
  return (scope.reference?.nodes ?? []).filter((node) => typeof node.module === "string" && enabledModules.has(node.module));
}
type Owner = { pkg?: Pick<RepositoryModel["packages"][number], "id" | "root" | "policy" | "contract"> | null; application?: RepositoryModel["applications"][number] | null };

function join(root: string, child: string) {
  return root === "." ? child : root + "/" + child;
}

/** Reuse the catalog's state contracts and policy effects, projecting only the
 * selected module's nodes onto actual declared roots. Host nodes never transfer. */
function scope(name: string, root: string, layers: PortableScope["layers"], portable: PortableArchitecture | null = null): PortableScope {
  if (!portable) return { name, root, layers, portable, reference: null, publicStyles: [] };
  if (portable.assets) layers = { ...layers, assets: join(root, portable.assets) };
  const reference = createReferenceArchitecture({ architecture: selections(portable) });
  const template = reference.nodes.find((node) => node.role === "feature")!;
  // A declared source-only workflow owns definitions. No application or
  // composition layer is inferred, so runtime placement remains unresolved.
  const sourceWorkflow = portable.sourceRoots.length && portable.extensions["workflow-state"]
    ? reference.nodes.find((node) => node.nodeId === "feature.workflow-state") : null;
  const nodes = reference.nodes.flatMap((node) => {
    if (node.owner !== template.owner) return [];
    if (node === template && sourceWorkflow) return [{ ...template, path: root, owner: name, open: true, allowFiles: true,
      stateRole: sourceWorkflow.stateRole, statePolicy: sourceWorkflow.statePolicy }];
    if (node.nodeId === "feature.workflow-state.runtime" && !portable.extensions.react && layers.composition) {
      return [{ ...node, owner: name, path: join(layers.composition, "workflow-state"), role: "composition",
        description: "Create and stop an actor instance for this workflow in composition." }];
    }
    const relative = node.path.slice(template.path.length + 1);
    const [layer, ...segments] = relative.split("/");
    if (node !== template && (!layers[layer] || layer === "ui" && !portable.extensions.ui)) return [];
    if (layer === "ui" && !portable.extensions.react && (node.module === "workflow-state" || node.nodeId === "feature.ui-hooks")) return [];
    const path = node === template ? root : [layers[layer], ...segments].join("/");
    return [{ ...node, owner: name, path,
      provenance: node.provenance.map((origin) => origin.owner === template.owner ? { ...origin, owner: name } : origin) }];
  });
  const owner = <T extends { owner: string }>(record: T): T => record.owner === template.owner ? { ...record, owner: name } : record;
  return { name, root, layers, portable, reference: { ...reference, nodes,
    decisionRecord: reference.decisionRecord.map(owner), extensionRecord: reference.extensionRecord.map(owner),
    moduleRecord: reference.moduleRecord.map((record) => ({ ...owner(record),
      paths: nodes.filter((node) => node.module === record.id).map((node) => node.path) })) }, publicStyles: [] };
}

function packageStyles(pkg: NonNullable<Owner["pkg"]>): string[] {
  return Object.values(pkg.contract?.entries ?? {}).filter((entry) => entry.kind === "asset" && /\.css$/i.test(entry.source))
    .map((entry) => join(pkg.root, entry.source));
}

function withPackageStyles(pkg: NonNullable<Owner["pkg"]>, scopes: PortableScope[]): PortableScope[] {
  const styles = packageStyles(pkg);
  return scopes.map((entry) => ({ ...entry, publicStyles: styles }));
}

export function portableServerScopes(architecture: ServerArchitectureConfig, root: string): PortableScope[] {
  return Object.keys(architecture.modules).map((id) => {
    const path = join(root, join(architecture.directories.units, id));
    const layers = Object.entries(architecture.layers).map(([role, layer]) => [role, join(path, layer)] as const);
    return scope(id, path, Object.fromEntries(layers), architecture.modules[id].portable);
  });
}

export function portableSeedDirectories(scopes: readonly PortableScope[]): string[] {
  return [...new Set(scopes.flatMap((entry) => portableScopeNodes(entry)
    .filter((node) => node.kind === "directory" && node.required)
    .map((node) => node.path)))].sort();
}

export function portableScopes({ pkg, application }: Owner): PortableScope[] {
  if (application?.profile.id === "node-server") {
    return portableServerScopes(application.architecture as ServerArchitectureConfig, application.root);
  }
  if (!pkg?.policy.enabled) return [];
  const { policy } = pkg;
  if (policy.layout === "flat" || policy.layout === "auto") {
    return withPackageStyles(pkg, (policy.portable?.sourceRoots ?? []).map((path) => scope(pkg.id, join(pkg.root, path), {}, policy.portable)));
  }
  const parent = packageFeatureRoot(policy.layers);
  const names = parent ? Object.keys(policy.features ?? {}) : [pkg.id];
  return withPackageStyles(pkg, names.map((name) => {
    const selected = parent ? packageFeaturePolicy(policy, name) : policy;
    const root = parent ? join(pkg.root, join(parent, name)) : pkg.root;
    const declared = Object.entries(selected.layers).filter(([role]) => !parent || policy.layers[role as keyof typeof policy.layers].includes("{feature}"));
    const layers = Object.fromEntries(declared.map(([role, path]) => [role, join(pkg.root, path)]));
    if (policy.sharedLayers?.shared) layers.shared = join(pkg.root, policy.sharedLayers.shared);
    return scope(name, root, layers, selected.portable);
  }));
}
