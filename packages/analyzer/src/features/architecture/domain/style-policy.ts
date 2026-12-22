import type { ArchitectureImportContext } from "#src/features/architecture/domain/import-boundaries.types.js";
import { createImportBoundaryEvaluator } from "#src/features/architecture/domain/import-boundary-policies.js";
import { resolveArchitectureImportModel } from "#src/features/architecture/domain/import-model.js";
import type { ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import { resolveArchitecturePath } from "#src/features/architecture/domain/node-inspection.js";

interface Model {
  globalEntry: string | null;
  globalDirectory: string | null;
  organization: string | null;
  classify(file: string): {
    component: ReferenceArchitecture["nodes"][number] | undefined;
    node: ReferenceArchitecture["nodes"][number] | null;
    global: boolean;
    globalEntry: boolean;
    allowed: boolean;
    context: ArchitectureImportContext | null;
  };
  boundary: ReturnType<typeof createImportBoundaryEvaluator>;
}
interface StyleLocation { line?: number; column?: number }
interface StyleEdge extends StyleLocation {
  file: string;
  specifier: string;
  kind: string;
  target?: string | null;
  external?: boolean;
  resourceQuery?: boolean;
}
interface StyleFacts {
  selectors?: readonly (StyleLocation & { localAnchor: boolean; globalEscape: boolean; selector: string })[];
  globalEffects?: readonly (StyleLocation & { kind: string })[];
}

export const STYLE_RULE_IDS = Object.freeze(["STYLE-001", "STYLE-002", "STYLE-003", "STYLE-004", "STYLE-005", "STYLE-006"]);
export const STYLE_BOUNDARY_RULE_IDS = Object.freeze(["BOUNDARY-003", "BOUNDARY-005", "BOUNDARY-007", "BOUNDARY-009",
  "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023"]);
const within = (file: string, parent?: string | null) => Boolean(parent && (file === parent || file.startsWith(`${parent}/`)));
const finding = (ruleId: string, file: string, detail: string, extra: StyleLocation = {}) => ({ ruleId, file, detail, ...extra });

/** Resolve stylesheet owners from the same reference nodes used by inspection and seed. */
export function createStylePolicyModel(references: readonly ReferenceArchitecture[], files: readonly string[] = [], publicStyles: readonly string[] = []): Model {
  const nodes = [...new Map(references.flatMap((reference) => reference.nodes).map((node) => [node.path, node])).values()];
  const globalEntry = nodes.find((node) => node.nodeId === "repository.global-styles")?.path ?? null;
  const globalDirectory = nodes.find((node) => node.nodeId === "repository.shared-ui-styles")?.path ?? null;
  const components = nodes.filter((node) => node.kind === "directory" && node.role === "ui" && node.uiRole === "components");
  const organization = references[0].decisionRecord.find((entry) => entry.id === "global-style-organization")?.value ?? null;
  // References can describe separate applications or portable package owners.
  // Resolve each file against its owning reference: policy effect identities are
  // repository scoped, so combining references with different application roots
  // would report a false identity collision before import contexts are produced.
  const contexts = new Map<string, ArchitectureImportContext | null>();
  const filesByReference = new Map<ReferenceArchitecture, string[]>();
  for (const file of files) {
    const reference = references.find((entry) => within(file,
      entry.nodes.find((node) => node.nodeId === "feature.boundary")?.path)) ??
      references.find((entry) => within(file, entry.nodes.find((node) => node.role === "source")?.path)) ?? references[0];
    filesByReference.set(reference, [...(filesByReference.get(reference) ?? []), file]);
  }
  for (const [reference, paths] of filesByReference) {
    const importModel = resolveArchitectureImportModel({ references: [reference], nodes: paths.map((path) => ({ path, kind: "file" })) });
    for (const node of importModel.nodes) contexts.set(node.path, node.targetContexts[0] ?? null);
  }
  const boundary = createImportBoundaryEvaluator();
  const classify = (file: string) => {
    const component = components.find((node) => within(file, node.path));
    const reference = references.find((entry) => within(file, entry.nodes.find((node) => node.nodeId === "feature.boundary")?.path)) ?? references[0];
    const node = resolveArchitecturePath(reference, file, "file").node;
    const global = within(file, globalDirectory);
    return { component, node, global, globalEntry: file === globalEntry,
      allowed: Boolean(component || publicStyles.includes(file) || global && (organization === "split" || file === globalEntry)),
      context: contexts.get(file) ?? null };
  };
  return { globalEntry, globalDirectory, organization, classify, boundary };
}

/** Evaluate syntax facts, without parsing source or reading the filesystem. */
export function evaluateStyleFile(
  model: Model, file: string, facts: StyleFacts,
): { line?: number; column?: number; ruleId: string; file: string; detail: string; }[] {
  const owner = model.classify(file);
  const findings = [];
  if (!owner.allowed) findings.push(finding("STYLE-001", file,
    "Place this stylesheet beside its owning UI components or application layout, or in the selected shared global styles area."));
  if (owner.component && !file.endsWith(".module.css")) findings.push(finding("STYLE-002", file,
    "Use a .module.css stylesheet imported by the owning component and apply its exported class names."));
  if (owner.component && file.endsWith(".module.css")) {
    for (const selector of facts.selectors ?? []) {
      if (selector.localAnchor && !selector.globalEscape) continue;
      findings.push(finding("STYLE-003", file,
        `Selector "${selector.selector}" must be anchored to a local class or ID without a global escape. Move document-wide rules to the global stylesheet.`, selector));
    }
    for (const effect of facts.globalEffects ?? []) findings.push(finding("STYLE-003", file,
      `Global CSS effect "${effect.kind}" belongs in the global stylesheet. Keep component declarations locally scoped.`, effect));
  }
  return findings;
}

function globalReachability(model: Model, edges: readonly StyleEdge[]) {
  const reachable = new Set(model.globalEntry ? [model.globalEntry] : []);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      if (edge.kind !== "css-import" || !reachable.has(edge.file) || !edge.target || !model.classify(edge.target).global || reachable.has(edge.target)) continue;
      reachable.add(edge.target);
      changed = true;
    }
  }
  return reachable;
}

/** Evaluate incoming stylesheet dependencies, including CSS @import and composes. */
export function evaluateStyleImports(
  model: Model, edges: readonly StyleEdge[], bootstraps: readonly string[],
): { line?: number; column?: number; ruleId: string; file: string; detail: string; }[] {
  const findings = [];
  const reachable = globalReachability(model, edges);
  for (const edge of edges) {
    const source = model.classify(edge.file);
    const target = edge.target ? model.classify(edge.target) : null;
    const importedModule = /\.module\.css(?:[?#].*)?$/.test(edge.specifier);
    if (target?.component && source.component?.path !== target.component.path) findings.push(finding("STYLE-004", edge.file,
      `Stylesheet "${edge.specifier}" belongs to ${target.component.path}. Import its component's public API instead of its private stylesheet.`, edge));
    if (model.globalEntry && (target?.global || edge.external && !importedModule)) {
      const allowed = target?.globalEntry
        ? bootstraps.includes(edge.file) && edge.kind === "static-import" && !edge.resourceQuery
        : reachable.has(edge.file) && edge.kind === "css-import" && !edge.resourceQuery;
      if (!allowed) findings.push(finding("STYLE-006", edge.file,
        `Load "${edge.specifier}" through ${model.globalEntry}; only the application bootstrap imports that entry and only its CSS import chain loads global fragments.`, edge));
    }
    if (!source.context || !target?.context) continue;
    for (const policy of model.boundary({ from: source.context, to: target.context, dependencyKind: edge.kind === "reexport" ? "export" : "import" })) {
      if (STYLE_BOUNDARY_RULE_IDS.includes(policy.ruleId)) findings.push(finding(policy.ruleId, edge.file, policy.description, edge));
    }
    if (target.context.owner !== "repository" && source.context.owner !== target.context.owner && !target.context.publicApi) {
      findings.push(finding("BOUNDARY-007", edge.file,
        `Use the public entrypoint of feature "${target.context.owner}"; its stylesheets are private implementation details.`, edge));
    }
  }
  if (model.globalEntry) for (const file of bootstraps) {
    if (!edges.some((edge) => edge.file === file && edge.target === model.globalEntry && edge.kind === "static-import" && !edge.resourceQuery)) {
      findings.push(finding("STYLE-005", file, `Import "${model.globalEntry}" directly from this application bootstrap so global styles load with the application.`));
    }
  }
  return findings;
}
