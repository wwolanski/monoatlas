import type { RunScope } from "#src/features/testing/application/ports/out/types/test-runner-port.js";

export interface UseCaseInput {
  root: string;
  config?: unknown;
  suiteId?: string;
  variantId?: string;
  gateId?: string;
  filename?: string;
  scope?: string;
  evidence?: unknown;
  force?: boolean;
  source?: string;
  signal?: AbortSignal;
  onProgress?: (event: Partial<RunScope> & { phase: string; gateId?: string }) => void;
}
