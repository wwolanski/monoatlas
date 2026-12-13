import type { TestingOperationOptions, TestingOperationReport } from "#src/features/testing/composition/node-public-contract.types.js";
import {
  inspectTestingSystem as implementInspectTestingSystem,
  discoverTestingSystem as implementDiscoverTestingSystem,
  runTestingSystem as implementRunTestingSystem,
  verifyTestingEvidence as implementVerifyTestingEvidence,
  importTestingEvidence as implementImportTestingEvidence,
} from "#src/features/testing/composition/testing-system.js";

export const inspectTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementInspectTestingSystem;

export const discoverTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementDiscoverTestingSystem;

export const runTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementRunTestingSystem;

export const verifyTestingEvidence: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementVerifyTestingEvidence;

export const importTestingEvidence: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementImportTestingEvidence;
