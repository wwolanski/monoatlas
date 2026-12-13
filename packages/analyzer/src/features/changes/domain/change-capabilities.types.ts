import type { ArchitectureContractChangeRequest } from "#src/features/architecture/index.js";

export type ChangeRequest = Omit<ArchitectureContractChangeRequest, "scope"> & {
  scope?: { kind: "repository" } | { kind: "application"; application: string };
};
