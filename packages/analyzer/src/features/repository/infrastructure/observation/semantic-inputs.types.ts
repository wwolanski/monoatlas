import type ts from "typescript";

export type Operation = "readFile" | "fileExists" | "directoryExists" | "realpath" | "getDirectories" | "readDirectory";
export type Probe = { [K in Operation]: [K, ...Parameters<NonNullable<typeof ts.sys[K]>>] }[Operation];
export interface ObservedProbe { probe: Probe; digest: string }
export type SemanticProbes = Map<string, ObservedProbe>;

export interface SemanticInputs {
  system: typeof ts.sys;
  paths: Set<string>;
  observations: SemanticProbes;
  stable: () => boolean;
  merge: (probes: SemanticProbes, consistent?: boolean) => void;
  fingerprint: () => string;
  current: () => boolean;
}
