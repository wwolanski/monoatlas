import type { TestingOperationOptions, TestingOperationReport } from "#src/features/testing/composition/node-public-contract.types.js";
import {
  inspectTestingSystem,
  discoverTestingSystem,
  runTestingSystem,
  verifyTestingEvidence,
  importTestingEvidence,
} from "#src/features/testing/composition/testing-system.js";

export const publicInspectTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = inspectTestingSystem;

export const publicDiscoverTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = discoverTestingSystem;

export const publicRunTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = runTestingSystem;

export const publicVerifyTestingEvidence: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = verifyTestingEvidence;

export const publicImportTestingEvidence: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = importTestingEvidence;
