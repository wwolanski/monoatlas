import type { TestingSystemDeclaration, TestingSystemV3Declaration } from "#src/features/architecture/domain/testing-system.types.js";

export type TestingSystemMigrationChoice = "preserve" | "recommended";

export interface TestingSystemMigrationChange {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly reason: string;
}

export interface TestingSystemMigrationProposal {
  readonly apiVersion: "monoatlas.testing-system-migration/v1";
  readonly choice: TestingSystemMigrationChoice;
  readonly sourceApiVersion: TestingSystemDeclaration["apiVersion"];
  readonly status: "changed" | "current";
  readonly target: TestingSystemV3Declaration;
  readonly changes: readonly TestingSystemMigrationChange[];
  readonly activation: {
    readonly vitestSuites: readonly string[];
    readonly executionPolicySuites: readonly string[];
    readonly newlyActivatedRuleIds: readonly string[];
  };
}
