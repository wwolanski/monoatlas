import { proposeTestingSystem, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import type { RepositoryModelConfig, TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";

type TestingOwnerReference = TestingSystemDeclaration["owners"][number]["owner"];

const unmanagedReason = "The owner was added by the repository editor without an established primary test suite; declare its suite before treating testing as managed.";

export function applicationTestingOwnerId(applicationId: string): TestingOwnerReference {
  return `application:${applicationId}`;
}

export function packageTestingOwnerId(packageId: string): TestingOwnerReference {
  return `package:${packageId}`;
}

/** Add the explicit owner-relative test scope required by an existing testing system. */
export function addRepositoryTestingOwnerScope(
  config: RepositoryModelConfig,
  owner: TestingOwnerReference,
  { sourceRoots = ["src"], testRoot = "tests" }: { sourceRoots?: string[]; testRoot?: string } = {},
): RepositoryModelConfig {
  const system = config.testingSystem;
  if (!system || system.owners.some((entry) => entry.owner === owner)) return config;

  return {
    ...config,
    testingSystem: {
      ...system,
      owners: [...system.owners, { owner, sourceRoots: [...sourceRoots], testRoot, management: "unmanaged", reason: unmanagedReason }],
      gates: system.gates.map((gate) => gate.scopeOwners.includes(owner)
        ? gate
        : { ...gate, scopeOwners: [...gate.scopeOwners, owner] }),
    },
  };
}

/** Start with explicit scopes. Managing a workspace requires an authored primary suite. */
export function declareTestingScope(config: RepositoryModelConfig, owner: TestingOwnerReference): RepositoryModelConfig {
  const proposal = config.testingSystem ?? proposeTestingSystem(resolveRepositoryModel(config));
  const system = config.testingSystem ?? {
    ...proposal,
    owners: proposal.owners.map((entry) => ({ ...entry, management: "unmanaged" as const, reason: unmanagedReason })),
  };
  if (owner !== "repository" || system.owners.some((entry) => entry.owner === owner)) {
    return { ...config, testingSystem: system };
  }
  return { ...config, testingSystem: { ...system, owners: [...system.owners, {
    owner: "repository", sourceRoots: [], testRoot: "tests", management: "managed", reason: null,
  }] } };
}

function rebasePath(value: string, previousRoot: string, root: string): string {
  if (previousRoot === root) return value;
  if (previousRoot === ".") {
    if (value === ".") return root;
    return root === "." ? value : `${root}/${value}`;
  }
  if (value === previousRoot) return root;
  if (!value.startsWith(`${previousRoot}/`)) return value;
  const suffix = value.slice(previousRoot.length + 1);
  return root === "." ? suffix : `${root}/${suffix}`;
}

/** Keep testing ownership and repository-relative suite paths aligned with an application rename or root change. */
export function updateRepositoryTestingOwner(
  config: RepositoryModelConfig,
  { previousOwner, owner, previousRoot, root }: {
    previousOwner: TestingOwnerReference;
    owner: TestingOwnerReference;
    previousRoot: string;
    root: string;
  },
): RepositoryModelConfig {
  const system = config.testingSystem;
  if (!system) return config;

  const ownerReference = (reference: TestingOwnerReference | null): TestingOwnerReference | null =>
    reference === previousOwner ? owner : reference;
  const nested = Object.values(config.workspaces).filter((entry) => entry.root !== root && (previousRoot === "." || entry.root.startsWith(previousRoot + "/")));
  const rebase = (value: string): string => nested.some((entry) => value === entry.root || value.startsWith(entry.root + "/"))
    ? value : rebasePath(value, previousRoot, root);

  return {
    ...config,
    testingSystem: {
      ...system,
      owners: system.owners.map((entry) => ({ ...entry, owner: ownerReference(entry.owner)! })),
      suites: system.suites.map((suite) => ({
        ...suite,
        owner: ownerReference(suite.owner)!,
        cwd: rebase(suite.cwd),
        config: suite.config === null ? null : rebase(suite.config),
        files: {
          ...suite.files,
          include: suite.files.include.map(rebase),
          exclude: suite.files.exclude.map(rebase),
        },
        participants: suite.participants.map((participant) => ({ ...participant, owner: ownerReference(participant.owner) })),
        prerequisites: suite.prerequisites.map((entry) => ({ ...entry, cwd: rebase(entry.cwd) })),
        coverage: {
          ...suite.coverage,
          include: suite.coverage.include.map(rebase),
          exclude: suite.coverage.exclude.map((entry) => ({ ...entry, path: rebase(entry.path) })),
        },
      })),
      gates: system.gates.map((gate) => ({ ...gate, scopeOwners: gate.scopeOwners.map((entry) => ownerReference(entry)!) })),
      requirements: system.requirements.map((requirement) => ({ ...requirement, owner: ownerReference(requirement.owner)! })),
      deviations: system.deviations.map((deviation) => ({ ...deviation, path: rebase(deviation.path) })),
    },
  };
}

/** Reconcile the generated unit suite without replacing other owners or their authored test policy. */
export function updateGeneratedClientTests(config: RepositoryModelConfig, generated: RepositoryModelConfig, applicationId: string, originalId = applicationId): RepositoryModelConfig {
  const owner = applicationTestingOwnerId(applicationId);
  const system = config.testingSystem;
  const target = generated.testingSystem;
  if (!system || !target) return config;
  const next = target.suites.find((suite) => suite.owner === owner && suite.runner === "vitest" && suite.kind === "unit");
  const existing = system.suites.find((suite) => suite.owner === owner && suite.runner === "vitest" && suite.kind === "unit" &&
    (suite.id === `${applicationId}-unit` || suite.id === `${originalId}-unit`));
  const suites = existing
    ? system.suites.flatMap((suite) => suite !== existing ? [suite] : next ? [{ ...suite, environment: next.environment }] : [])
    : next ? [...system.suites, next] : system.suites;
  const generatedGate = target.gates.find((gate) => gate.id === "generated-primary");
  const gates = system.gates.map((gate) => {
    if (gate.id !== generatedGate?.id || Boolean(existing) === Boolean(next)) return gate;
    const addition = next && generatedGate.requiredSuites.find((item) => item.suite === next.id);
    return { ...gate, requiredSuites: addition ? [...gate.requiredSuites, addition] : gate.requiredSuites.filter((item) => item.suite !== existing?.id) };
  });
  return { ...config, testingSystem: { ...system, suites, gates } };
}
