import type { ArchitectureElement } from "#src/features/architecture/domain/architecture-elements.types.js";
/** A requirement inherits its possible owners from the element it inspects. */
export const workspaceProfiles = { client: "react-client", server: "node-server", package: "package" } as const;
type Profile = typeof workspaceProfiles[keyof typeof workspaceProfiles] | "repository";

const { client, server } = workspaceProfiles;
const application = [client, server] as const;
const workspace = [...application, workspaceProfiles.package] as const;
const source = [...workspace, "repository"] as const;
const feature = [client, workspaceProfiles.package] as const;

export const architectureElements = {
  repositoryConfiguration: ["repository"],
  application,
  workspace,
  source,
  sourceFile: workspace,
  typeScriptSource: workspace,
  typeContract: workspace,
  typedExpression: workspace,
  importSpecifier: workspace,
  moduleEntry: workspace,
  moduleSource: workspace,
  moduleLayer: workspace,
  workflowModule: workspace,
  integrationOwner: workspace,
  browserModule: feature,
  dependencyPlan: workspace,
  testPlan: workspace,
  declaredPath: workspace,
  project: source,
  testSuite: source,
  feature,
  clientModule: [client],
  serverModule: [server],
  packageFeature: [workspaceProfiles.package],
  packageContract: [workspaceProfiles.package],
  browserEntry: feature,
  httpOperation: [server],
  apiConsumer: workspace,
  generatedArtifact: workspace,
  browserExport: [client],
  browserEnvironment: feature,
} as const satisfies Record<string, readonly Profile[]>;

export function elementSupportsOwner(element: ArchitectureElement, profile: string): boolean {
  return architectureElements[element].some((candidate) => candidate === profile);
}
