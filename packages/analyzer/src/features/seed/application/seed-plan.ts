import {
  architectureDecisionCatalog, getSeedExampleAvailability, getSeedExclusionReason,
  getSeedGenerationRequirements, resolveInjectedOperationExamplePaths,
} from "#src/features/architecture/index.js";
import type {
  ArchitectureOrigin, ArchitectureReferenceNode, ArchitectureSeedEntry, ArchitectureSeedPlan,
  DecisionReferenceArchitecture, SeedSelection,
} from "#src/features/architecture/index.js";

interface SeedPlanOptions {
  readonly includeRoots?: readonly ("packages" | "tests")[];
  readonly selection?: Partial<SeedSelection>;
}

interface SeedPlanOperations {
  readonly renderTemplate: SeedTemplateRenderer;
}

interface SeedPlanEntry extends Omit<ArchitectureSeedEntry, "provenance" | "content"> {
  provenance: ArchitectureOrigin[];
  content?: string;
}

interface SeedPlanNode extends ArchitectureReferenceNode {
  readonly markerTemplateId?: string;
  readonly markerTemplateVersion?: number;
  readonly technical?: boolean;
}

interface SeedEntryOptions {
  readonly content?: string;
  readonly templateId?: string;
  readonly templateVersion?: number;
  readonly templateValues?: Readonly<Record<string, string>>;
}

type SeedTemplateRenderer = (
  templateId: string,
  node: ArchitectureReferenceNode,
  values?: Readonly<Record<string, string>>,
) => string;

function pairKey({ nodeId, owner }: Pick<ArchitectureReferenceNode, "nodeId" | "owner">): string {
  return `${nodeId}\0${owner}`;
}

function validateSeedNodes(nodes: readonly ArchitectureReferenceNode[]): Set<string> {
  const declaredPaths = new Set(nodes.map((node) => node.path));
  for (const node of nodes) {
    if (["source", "packages", "tests"].includes(node.role)) continue;
    const parent = node.path.slice(0, node.path.lastIndexOf("/"));
    if (!declaredPaths.has(parent)) throw new TypeError(`Seed node "${node.nodeId}" has no declared parent "${parent}"`);
  }
  return declaredPaths;
}

function validateExclusions(
  excluded: NonNullable<SeedSelection["excluded"]>, allNodes: readonly ArchitectureReferenceNode[], reference: DecisionReferenceArchitecture,
): { keys: Set<string>; byIdentity: Map<string, ArchitectureReferenceNode> } {
  const byIdentity = new Map(allNodes.filter((node) => node.nodeId && node.owner).map((node) => [pairKey(node), node]));
  const excludedKeys = new Set<string>();
  for (const item of excluded) {
    if (!item || typeof item.nodeId !== "string" || typeof item.owner !== "string") throw new TypeError("Seed exclusions require nodeId and owner");
    const key = pairKey(item);
    if (excludedKeys.has(key)) throw new TypeError(`Duplicate seed exclusion "${item.nodeId}" for "${item.owner}"`);
    excludedKeys.add(key);
    const node = byIdentity.get(key);
    if (!node) throw new TypeError(`Unknown seed node "${item.nodeId}" for "${item.owner}"`);
    const reason = getSeedExclusionReason(node, reference);
    if (reason) throw new TypeError(reason);
  }
  return { keys: excludedKeys, byIdentity };
}

function validateExamples(examples: NonNullable<SeedSelection["examples"]>, reference: DecisionReferenceArchitecture): void {
  const exampleKeys = new Set<string>();
  for (const item of examples) {
    if (!item || typeof item.id !== "string" || typeof item.owner !== "string") throw new TypeError("Example selections require id and owner");
    const key = `${item.id}\0${item.owner}`;
    if (exampleKeys.has(key)) throw new TypeError(`Duplicate example selection "${item.id}" for "${item.owner}"`);
    exampleKeys.add(key);
    const definition = architectureDecisionCatalog.examples?.[item.id];
    if (!definition) throw new TypeError(`Unknown seed example "${item.id}"`);
    const availability = getSeedExampleAvailability(item.id, reference);
    if (!availability.available) throw new TypeError(availability.reasons.join(" "));
    if (definition.owner !== "feature" || !reference.nodes.some((node) => node.role === "feature" && node.owner === item.owner)) {
      throw new TypeError(`Example "${item.id}" is unavailable for owner "${item.owner}"`);
    }
  }
}

function validateStorageSelections(
  storage: NonNullable<SeedSelection["storage"]>, allNodes: readonly ArchitectureReferenceNode[],
): Map<string, boolean> {
  const storageByOwner = new Map<string, boolean>();
  for (const item of storage) {
    if (!item || typeof item.owner !== "string" || typeof item.enabled !== "boolean") {
      throw new TypeError("Storage selections require a feature owner and boolean enabled value");
    }
    if (storageByOwner.has(item.owner)) throw new TypeError(`Duplicate storage selection for "${item.owner}"`);
    if (!allNodes.some((node) => node.role === "feature" && node.owner === item.owner)) {
      throw new TypeError(`Storage selection owner "${item.owner}" is not a feature in this seed plan`);
    }
    storageByOwner.set(item.owner, item.enabled);
  }
  return storageByOwner;
}

function addRequiredChildren(
  ordered: readonly SeedPlanNode[], selected: Map<string, SeedPlanNode>,
  isIncludedRoot: (node: SeedPlanNode) => boolean, isExcluded: (node: SeedPlanNode) => boolean,
  addParents: (node: SeedPlanNode) => void,
): void {
  let addedRequiredChild = true;
  while (addedRequiredChild) {
    addedRequiredChild = false;
    for (const node of ordered) {
      if (!isIncludedRoot(node) || isExcluded(node) || selected.has(node.path) ||
          !(node.required || node.presence === "required")) continue;
      const parentPath = node.path.slice(0, node.path.lastIndexOf("/"));
      if (!selected.has(parentPath)) continue;
      selected.set(node.path, node);
      addParents(node);
      addedRequiredChild = true;
    }
  }
}

function addSelectedExamples(
  examples: NonNullable<SeedSelection["examples"]>, reference: DecisionReferenceArchitecture,
  allNodes: readonly ArchitectureReferenceNode[], selected: Map<string, SeedPlanNode>,
  isExcluded: (node: SeedPlanNode) => boolean, addParents: (node: SeedPlanNode) => void,
): void {
  for (const item of examples) {
    const definition = architectureDecisionCatalog.examples[item.id];
    for (const definitionNode of definition.nodes) {
      const node = allNodes.find((candidate) => candidate.nodeId === definitionNode.nodeId && candidate.owner === item.owner);
      const requiredExtensions = typeof definitionNode.requires === "string" ? [definitionNode.requires] : definitionNode.requires ?? [];
      if (!node && requiredExtensions.some((extensionId) =>
        !reference.extensionRecord.some((extension) => extension.id === extensionId && extension.enabled))) continue;
      if (!node) throw new TypeError(`Example "${item.id}" is unavailable for owner "${item.owner}"`);
      if (isExcluded(node)) throw new TypeError(`Example "${item.id}" conflicts with an excluded example node`);
      selected.set(node.path, node);
      addParents(node);
    }
  }
}

function pruneEmptyOptionalDirectories(selected: Map<string, SeedPlanNode>): void {
  for (const node of [...selected.values()].sort((a, b) => b.path.length - a.path.length)) {
    if (node.kind !== "directory" || node.required || ["feature", "packages", "tests"].includes(node.role)) continue;
    if (![...selected.keys()].some((path) => path.startsWith(`${node.path}/`))) selected.delete(node.path);
  }
}

function selectedReason(node: ArchitectureReferenceNode): ArchitectureSeedEntry["reason"] {
  if (node.contentKind === "example") return { code: "selected-example", message: `Explicitly selected the "${node.exampleSet}" example set for ${node.owner}.` };
  if (node.contentKind === "starter") return { code: "selected-starter", message: `Optional neutral implementation. Its filename and content can be replaced while preserving the ${node.module ?? node.role} contract. ${node.description}` };
  if (node.role === "feature") return { code: "selected-feature", message: "The explicitly selected feature needs its public boundary." };
  if (["packages", "tests"].includes(node.role)) return { code: "selected-root", message: `Explicitly selected ${node.role} root for this new repository.` };
  if (node.requirement === "feature-entrypoint") return { code: "feature-entrypoint", message: "Default public entrypoint for the BOUNDARY-007 alternatives." };
  const origin = node.provenance?.findLast((entry) => entry.kind !== "blueprint");
  if (origin) {
    const value = "value" in origin ? origin.value : undefined;
    return { code: "active-responsibility", message: `Selected ${origin.kind} "${origin.id}"${value === undefined ? "" : ` = ${value}`} contributes this ${node.kind}. ${node.description}` };
  }
  if (node.required) return { code: node.kind === "file" ? "required-file" : "required-boundary", message: `Required by the architecture inside its active parent. ${node.description}` };
  return { code: node.kind === "file" ? "required-file" : "selected-boundary", message: node.description };
}

function makeEntry(
  renderTemplate: SeedTemplateRenderer,
  node: SeedPlanNode,
  reason: ArchitectureSeedEntry["reason"],
  { content, templateId, templateVersion, templateValues }: SeedEntryOptions = {},
): SeedPlanEntry {
  let renderedContent: string | undefined;
  if (node.kind === "file") {
    const resolvedTemplateId = templateId ?? node.templateId;
    if (content === undefined && !resolvedTemplateId) throw new TypeError(`Seed file "${node.path}" does not declare a template.`);
    renderedContent = content ?? renderTemplate(resolvedTemplateId!, {
      ...node,
      templateVersion: templateVersion ?? node.templateVersion,
    }, templateValues);
  }
  return {
    ...node,
    path: node.path,
    kind: node.kind,
    nodeId: node.nodeId,
    owner: node.owner,
    contentKind: node.contentKind ?? (node.kind === "file" ? "base" : "structural"),
    required: Boolean(node.required || node.presence === "required"),
    reason,
    provenance: [...(node.provenance ?? [])],
    ...(node.kind === "file" ? {
      content: renderedContent,
      templateId: templateId ?? node.templateId,
      templateVersion: templateVersion ?? node.templateVersion,
    } : {}),
  };
}

function exampleTemplateValues(node: ArchitectureReferenceNode, reference: DecisionReferenceArchitecture): Readonly<Record<string, string>> | undefined {
  const inventoryReservationTemplates = new Set([
    "seed.example.inventory-reservation.use-case",
    "seed.example.inventory-reservation.adapter",
    "seed.example.inventory-reservation.composition",
  ]);
  if (node.templateId && inventoryReservationTemplates.has(node.templateId)) {
    const sourceRoot = reference.nodes.find((entry) => entry.role === "source")?.path;
    const specifier = (nodeId: string): string => {
      const target = reference.nodes.find((entry) => entry.nodeId === nodeId && entry.kind === "file");
      if (!sourceRoot || !target || !target.path.startsWith(`${sourceRoot}/`)) {
        throw new TypeError(`Inventory reservation example cannot resolve "${nodeId}" inside its feature source.`);
      }
      return `@/${target.path.slice(sourceRoot.length + 1).replace(/\.tsx?$/, ".js")}`;
    };
    if (node.templateId === "seed.example.inventory-reservation.use-case") {
      return { portSpecifier: specifier("feature.example.inventory-reservation.port"),
        domainSpecifier: specifier("feature.example.inventory-reservation.reserve-stock") };
    }
    if (node.templateId === "seed.example.inventory-reservation.adapter") {
      return { portSpecifier: specifier("feature.example.inventory-reservation.port") };
    }
    return {
      adapterSpecifier: specifier("feature.example.inventory-reservation.adapter"),
      useCaseSpecifier: specifier("feature.example.inventory-reservation.use-case"),
      uiSpecifier: specifier("feature.example.inventory-reservation.ui"),
    };
  }
  if (!new Set([
    "seed.example.injected-operation.composition",
    "seed.example.injected-operation.memory-adapter",
    "seed.example.injected-operation.http-adapter",
  ]).has(node.templateId ?? "")) return undefined;
  const { specifiers } = resolveInjectedOperationExamplePaths(reference);
  if (node.templateId === "seed.example.injected-operation.memory-adapter") {
    return { contractSpecifier: specifiers.contract };
  }
  if (node.templateId === "seed.example.injected-operation.http-adapter") {
    return { contractSpecifier: specifiers.contract, transportSpecifier: specifiers.httpTransport };
  }
  return {
    contractSpecifier: specifiers.contract,
    useCaseSpecifier: specifiers.useCase,
    adapterSpecifier: specifiers.adapter,
    httpAdapterImport: specifiers.httpAdapter
      ? `import { createHttpOperationAdapter } from "${specifiers.httpAdapter}";\n`
      : "",
    httpAdapterComposition: specifiers.httpAdapter
      ? `\nexport async function runHttpInjectedOperation(request?: typeof fetch): Promise<void> {\n  const adapter = createHttpOperationAdapter(request);\n  await runInjectedOperation(adapter, { key: "example", value: "injected operation" });\n}\n`
      : "",
  };
}

/** Return the complete, deterministic source-file projection for one resolved feature. */
export function getArchitectureSeedPlan(
  reference: DecisionReferenceArchitecture,
  { includeRoots = [], selection = { excluded: [], examples: [] } }: SeedPlanOptions = {},
  { renderTemplate }: SeedPlanOperations,
): ArchitectureSeedPlan {
  if (includeRoots.some((role) => !["packages", "tests"].includes(role))) {
    throw new TypeError("Seed includeRoots only accepts packages and tests");
  }
  if (new Set(includeRoots).size !== includeRoots.length) throw new TypeError("Seed includeRoots contains duplicates");
  const excluded = selection.excluded ?? [];
  const examples = selection.examples ?? [];
  const storage = selection.storage ?? [];
  if (selection.starters !== undefined && typeof selection.starters !== "boolean") throw new TypeError("Seed selection starters must be a boolean");
  if (![excluded, examples, storage].every(Array.isArray)) throw new TypeError("Seed selection requires storage, excluded and examples arrays");
  const allNodes = reference.nodes;
  validateSeedNodes(allNodes);
  const nodes: SeedPlanNode[] = allNodes.filter((node) => node.contentKind !== "example" && node.presence !== "illustrative");
  const { keys: excludedKeys, byIdentity } = validateExclusions(excluded, allNodes, reference);

  validateExamples(examples, reference);
  const storageByOwner = validateStorageSelections(storage, allNodes);

  const selected = new Map<string, SeedPlanNode>();
  const ordered = [...nodes].sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  const isIncludedRoot = (node: SeedPlanNode) =>
    !["packages", "package", "tests"].includes(node.role) ||
    includeRoots.includes(node.role === "package" ? "packages" : node.role as "packages" | "tests");
  const isExcluded = (node: SeedPlanNode) => [...excludedKeys].some((key) => {
    const ancestor = byIdentity.get(key);
    return ancestor && ancestor.owner === node.owner &&
      (node.path === ancestor.path || node.path.startsWith(`${ancestor.path}/`));
  });
  const starterSelected = (node: SeedPlanNode) => node.nodeId === "feature.storage-file"
    ? (storageByOwner.get(node.owner ?? "") ?? selection.starters === true)
    : selection.starters === true;

  // Select actual files and explicit roots first. Optional directories are
  // derived from those choices below instead of becoming choices themselves.
  for (const node of ordered) {
    if (!isIncludedRoot(node) || isExcluded(node) || node.contentKind === "example") continue;
    if (node.kind === "directory") {
      if (node.role === "source" || node.role === "feature" || node.role === "packages" || node.role === "tests") {
        selected.set(node.path, node);
      }
      continue;
    }
    if (node.contentKind === "starter" && starterSelected(node)) selected.set(node.path, node);
  }

  const addParents = (node: SeedPlanNode) => {
    let parentPath = node.path.slice(0, node.path.lastIndexOf("/"));
    while (parentPath) {
      if (selected.has(parentPath)) {
        parentPath = parentPath.slice(0, parentPath.lastIndexOf("/"));
        continue;
      }
      const parent = ordered.find((candidate) => candidate.path === parentPath);
      if (!parent || !isIncludedRoot(parent) || isExcluded(parent)) break;
      selected.set(parent.path, parent);
      parentPath = parent.path.slice(0, parent.path.lastIndexOf("/"));
    }
  };
  for (const node of [...selected.values()]) addParents(node);

  // Required children are generated only below a parent already selected by
  // a file, an explicit root, or another required child. A child cannot make
  // an otherwise optional parent appear on its own.
  addRequiredChildren(ordered, selected, isIncludedRoot, isExcluded, addParents);

  for (const { node, message } of getSeedGenerationRequirements(reference)) {
    const parentPath = node.path.slice(0, node.path.lastIndexOf("/"));
    if (selected.has(parentPath) && !selected.has(node.path)) throw new TypeError(message);
  }

  // Add selected example sets only after validating their complete feature ownership.
  addSelectedExamples(examples, reference, allNodes, selected, isExcluded, addParents);

  // Keep optional directories only when selected content gives them a purpose.
  pruneEmptyOptionalDirectories(selected);
  const entries = [...selected.values()].map((node) => makeEntry(renderTemplate, node, selectedReason(node), {
    templateValues: exampleTemplateValues(node, reference),
  }));

  for (const example of examples.filter((entry) => entry.id === "injected-operation")) {
    const resolved = resolveInjectedOperationExamplePaths(reference);
    const memory = entries.find((entry) => entry.owner === example.owner && entry.templateId === "seed.example.injected-operation.memory-adapter");
    if (memory && memory.path !== resolved.paths.adapter) entries.splice(entries.indexOf(memory), 1);
    if (entries.some((entry) => entry.owner === example.owner && entry.path === resolved.paths.adapter)) continue;
    const adapterNode = {
      ...resolved.adapters,
      path: resolved.paths.adapter,
      nodeId: "feature.example.injected-operation.adapter",
      owner: example.owner,
      module: resolved.portsAndAdapters ? "ports-and-adapters" : resolved.adapters.module,
      role: "infrastructure",
      kind: "file",
      technical: false,
      presence: "optional",
      contentKind: "example",
      exampleSet: example.id,
      provenance: [{ kind: "example", id: example.id, owner: example.owner, scope: "feature", source: "catalog" }],
      templateId: "seed.example.injected-operation.memory-adapter",
      templateVersion: 1,
    } satisfies SeedPlanNode;
    entries.push(makeEntry(renderTemplate, adapterNode, selectedReason(adapterNode), {
      templateValues: { contractSpecifier: resolved.specifiers.contract },
    }));
  }
  for (const node of selected.values()) {
    if (node.kind !== "directory" || !node.required) continue;
    const hasChildren = [...selected.keys()].some((candidate) => candidate.startsWith(`${node.path}/`));
    if (hasChildren) continue;
    const nodeWithoutSelection = { ...node };
    delete nodeWithoutSelection.seedSelection;
    const marker: SeedPlanNode = { ...nodeWithoutSelection, path: `${node.path}/.gitkeep`, nodeId: `${node.nodeId}.gitkeep`, kind: "file", presence: "optional", required: false,
      contentKind: "structural", templateId: node.markerTemplateId ?? "seed.directory-marker", templateVersion: node.markerTemplateVersion ?? 1 };
    entries.push(makeEntry(renderTemplate, marker, { code: "empty-directory-marker", message: `Keep the selected empty ${node.role} directory in version control.` }));
  }

  for (const example of examples) {
    const definition = architectureDecisionCatalog.examples[example.id];
    for (const item of definition.publicExports ?? []) {
      if ((item.requires ?? []).some((extensionId) =>
        !reference.extensionRecord.some((extension) => extension.id === extensionId && extension.enabled))) continue;
      const entry = entries.find((candidate) => candidate.nodeId === item.nodeId && candidate.owner === example.owner);
      const target = entries.find((candidate) => candidate.nodeId === item.targetNodeId && candidate.owner === example.owner);
      if (!entry || !target) throw new TypeError(`Example "${example.id}" public export target is not in the selected plan`);
      if (typeof entry.content !== "string") throw new TypeError(`Example "${example.id}" public entry has no generated source content.`);
      const sourceRoot = reference.nodes.find((node) => node.role === "source")?.path;
      if (!sourceRoot || !target.path.startsWith(`${sourceRoot}/`)) throw new TypeError(`Example "${example.id}" public export target is outside the source root`);
      const sourceRelative = target.path.slice(sourceRoot.length + 1).replace(/\.tsx?$/, ".js");
      entry.content += `\nexport { ${item.name} } from "@/${sourceRelative}";\n`;
      entry.provenance = [...entry.provenance, { kind: "example", id: example.id, scope: "feature", owner: example.owner, source: "catalog" }];
    }
  }

  entries.sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  return { apiVersion: "monoatlas.architecture-seed/v2", entries };
}
