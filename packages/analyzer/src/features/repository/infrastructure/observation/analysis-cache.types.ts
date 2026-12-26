import type { analysisSnapshot } from "#src/features/repository/infrastructure/observation/analysis-snapshot.js";

export interface Stats {
  hits: Record<string, number>; misses: Record<string, number>; writes: Record<string, number>;
  bypassed: Record<string, string>; invalid: number; freshness?: string; freshnessCauses?: Array<"cache-input" | "installation" | "observed-dependency" | "dynamic-input" | "selection" | "cache-verification">;
}

export type AnalysisCache = ReturnType<typeof analysisSnapshot> & {
  generation: string;
  fileDigests?: Map<string, string>;
  stats: Stats;
  dynamicInputs: string | null;
  observeFile(this: void, filename: string, exists: boolean): void;
  observeScript(this: void, filename: string, fingerprint: string): void;
  freshness(): "unknown" | "stale-inputs" | "current";
  get<T = unknown>(kind: string, id: string): T | undefined;
  put(kind: string, id: string, value: unknown): void;
  commit(allowWrite?: boolean): boolean;
  close(): void;
};
