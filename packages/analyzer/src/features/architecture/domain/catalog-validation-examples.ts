import { isArray } from "#src/features/architecture/domain/array-validation.js";
import { skeleton } from "#src/features/architecture/domain/catalog-data.js";
import { libraryIntegrationCatalog } from "#src/features/architecture/domain/library-integrations.js";
import type {
  ArchitectureDecisionCatalog, ArchitectureDecisionOption, ArchitectureNodeContribution, ArchitectureRequirement, SemanticIdentity,
} from "#src/features/architecture/domain/model.types.js";

type Failure = (field: string, message: string) => never;
type RefValidator = (values: readonly (string | undefined)[], allowed: readonly string[], field: string) => void;
type IdentityValidator = (value: SemanticIdentity, field: string) => void;
type RequirementValidator = (definition: Pick<ArchitectureDecisionOption, "requiresDecisions">, field: string) => void;
type NodeValidator = (node: ArchitectureNodeContribution, field: string, fail: Failure) => void;
const extensionIdsFor = (requirement?: ArchitectureRequirement) => typeof requirement === "string" ? [requirement] : [...(requirement ?? [])];

export function validateCatalogExamples(
  catalog: ArchitectureDecisionCatalog, extensions: string[], fail: Failure, refs: RefValidator,
  identity: IdentityValidator, choiceRequirements: RequirementValidator, validateNode: NodeValidator,
): void {
  const exampleNodeIds = new Set<string>();
  for (const [id, example] of Object.entries(catalog.examples ?? {})) {
    const field = `examples.${id}`;
    identity(example.identity, `${field}.identity`);
    refs(extensionIdsFor(example.requires), extensions, `${field}.requires`);
    choiceRequirements(example, field);
    if (example.owner !== "feature" || !isArray(example.nodes) || (!example.nodes.length && !example.integration)) {
      fail(field, "must declare feature-owned nodes or a runtime integration example");
    }
    if (example.integration) {
      const integration = libraryIntegrationCatalog.integrations[example.integration];
      if (!integration || integration.seed?.example !== id) fail(field, "runtime example must match its integration adapter");
    }
    validateExampleNodes(example.nodes, id, field, exampleNodeIds, validateNode, fail);
    validateExampleExports(example.nodes, example.publicExports ?? [], field, extensions, refs, fail);
  }
}

function validateExampleNodes(
  nodes: readonly ArchitectureNodeContribution[], id: string, field: string, seen: Set<string>,
  validateNode: NodeValidator, fail: Failure,
) {
  for (const node of nodes) {
    validateNode(node, `${field}.nodes`, fail);
    if (node.contentKind !== "example" || node.exampleSet !== id) fail(`${field}.nodes`, "example nodes must identify their example set");
    if (node.kind === "file" && !/^_.+\.example\.[^.]+$/.test(node.path.split("/").at(-1) ?? "")) {
      fail(`${field}.nodes`, "example filenames must use _<scenario-artifact>.example.<extension>; declare the set identity in exampleSet");
    }
    if (seen.has(node.nodeId)) fail(`${field}.nodes`, `duplicate example nodeId "${node.nodeId}"`);
    seen.add(node.nodeId);
  }
}

function validateExampleExports(
  nodes: readonly ArchitectureNodeContribution[], entries: ArchitectureDecisionCatalog["examples"][string]["publicExports"],
  field: string, extensions: string[], refs: RefValidator, fail: Failure,
) {
  for (const entry of entries ?? []) {
    const exportField = `${field}.publicExports`;
    if (!entry || typeof entry !== "object" || isArray(entry)) fail(exportField, "must be a public export record");
    for (const key of Object.keys(entry)) if (!["nodeId", "name", "targetNodeId", "requires", "runtimeView"].includes(key)) fail(exportField, `unknown field "${key}"`);
    if (entry.runtimeView !== undefined && typeof entry.runtimeView !== "boolean") fail(exportField, "runtimeView must be a boolean");
    if (typeof entry.nodeId !== "string" || !/^[a-z][a-z0-9.-]*$/.test(entry.nodeId)) fail(exportField, "must identify a stable public-entry node");
    if (typeof entry.name !== "string" || !/^[A-Za-z_$][\w$]*$/.test(entry.name)) fail(`${field}.publicExports`, "must declare named exports");
    if (!nodes.some((node) => node.nodeId === entry.targetNodeId && node.kind === "file")) fail(`${field}.publicExports`, "targetNodeId must identify an example file");
    if (entry.requires !== undefined) refs(entry.requires, extensions, `${field}.publicExports.requires`);
  }
}

export function validateCatalogGenerationDependencies(
  catalog: ArchitectureDecisionCatalog, extensions: string[], decisions: string[], fail: Failure,
  refs: RefValidator, choiceRequirements: RequirementValidator,
): void {
  for (const [index, dependency] of (catalog.generationDependencies ?? []).entries()) {
    const field = `generationDependencies.${index}`;
    if (!dependency.when || typeof dependency.when.enabled !== "boolean" || typeof dependency.when.value !== "string") fail(field, "must declare an extension and decision condition");
    refs([dependency.when.extension], extensions, `${field}.when.extension`);
    refs([dependency.when.decision], decisions, `${field}.when.decision`);
    refs([dependency.when.value], Object.keys(catalog.decisions[dependency.when.decision].options), `${field}.when.value`);
    choiceRequirements(dependency.when, `${field}.when`);
    if (!dependency.requires || typeof dependency.requires.nodeId !== "string" || !["repository", "feature"].includes(dependency.requires.owner)) fail(field, "must identify a required seed node");
    if (!generationNodes(catalog).some((node) => node.nodeId === dependency.requires.nodeId && node.owner === dependency.requires.owner)) {
      fail(`${field}.requires`, "must reference a known seed node with matching ownership");
    }
    if (typeof dependency.message !== "string" || !dependency.message) fail(field, "must explain the generation dependency");
  }
}

function generationNodes(catalog: ArchitectureDecisionCatalog): ArchitectureNodeContribution[] {
  return [...skeleton, ...Object.values(catalog.extensions).flatMap((extension) => extension.nodes),
    ...Object.values(catalog.decisions).flatMap((decision) => Object.values(decision.options).flatMap((option) => option.nodes))];
}
