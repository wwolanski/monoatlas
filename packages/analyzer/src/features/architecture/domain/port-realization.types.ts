import type { PortAdapterGraph, PortAdapterLocation } from "#src/features/architecture/domain/import-boundaries.types.js";

export type PortRealizationRule = "API-027" | "API-028" | "BOUNDARY-077";
export type PortRealizationStatus = "observed" | "unknown" | "not-applicable";

export interface PortRealizationOwner {
  readonly id: string;
  readonly path: string;
}

export interface LegacyPortBindingEntry {
  readonly file: string;
  readonly export: string;
}

export interface PortRealizationInput {
  readonly owner: PortRealizationOwner;
  readonly graph: PortAdapterGraph;
  readonly boundary063Entries?: readonly LegacyPortBindingEntry[];
}

export interface PortRealizationEvidence {
  readonly relation: string;
  readonly port?: string;
  readonly source?: string;
  readonly candidate?: string;
  readonly site?: PortAdapterLocation;
  readonly status?: string;
  readonly reason?: string;
}

export interface PortRealizationFinding {
  readonly ruleId: PortRealizationRule;
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
  readonly details: string;
  readonly evidence: readonly PortRealizationEvidence[];
}

export interface PortRealizationUnknown {
  readonly ruleId: PortRealizationRule;
  readonly path?: string;
  readonly reason: string;
  readonly evidence: readonly PortRealizationEvidence[];
}

export interface PortRealizationRuleAssessment {
  readonly ruleId: PortRealizationRule;
  readonly status: PortRealizationStatus;
  readonly paths: readonly string[];
  readonly evidence: readonly PortRealizationEvidence[];
  readonly reason?: string;
}

export interface PortRealizationResult {
  readonly findings: readonly PortRealizationFinding[];
  readonly unknown: readonly PortRealizationUnknown[];
  readonly rules: readonly PortRealizationRuleAssessment[];
}
