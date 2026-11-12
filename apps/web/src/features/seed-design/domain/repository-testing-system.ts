import type { RepositoryModelConfig, TestingSystemDeclaration } from "@repoatlas/analyzer/architecture";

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
  const rebase = (value: string): string => rebasePath(value, previousRoot, root);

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
