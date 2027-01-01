import type { PortAdapterContract, PortAdapterGraph, PortAdapterLocation, PortAdapterSymbol } from "#src/features/architecture/index.js";
import type { Settings } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import type { SemanticPortTypes } from "#src/features/repository/application/ports/in/types/semantic-port-observation-port.js";
import type { sourceLocation } from "#src/features/repository/infrastructure/observation/port-adapter/ast.js";

export type Direction = "in" | "out";

export interface TypeTarget {
  symbol: CollectedSymbol | null; file: string; name: string; owner: string | null;
  direction?: Direction | null; isPort: boolean; sameOwner: boolean;
}

export interface BoundaryNode { owner: string; nodeId: string; path: string; role?: string; kind?: string }

export interface Reference {
  profile?: string; version?: number;
  nodes: readonly BoundaryNode[];
  decisionRecord?: readonly { id: string; value: unknown; active: boolean }[];
  extensionRecord?: readonly { id: string; enabled: boolean }[];
}

export type References = Reference | readonly Reference[] | undefined;

export interface CollectorOptions {
  root?: string;
  settings?: Settings;
  semanticPortTypes?: SemanticPortTypes;
  references?: References;
  files?: readonly string[];
  sources?: ReadonlyMap<string, string>;
  contractFiles?: readonly string[];
  resolveTypeSpecifier?: (request: { path: string; specifier: string; kind: "type"; form: "import"; host: "node" }) =>
    { status: string; reason?: string | null; toWorkspaceId?: string | null; sourceTarget?: string | null; target?: string | null } | null;
}

export type CollectedSymbol = PortAdapterSymbol & { responsibilities: string[]; direction?: Direction };

export type AdapterPoint = PortAdapterGraph["adapterPoints"][number] & { provenance?: string };

export type PortContract = PortAdapterContract;

export interface CompositionEntry { hasApplicationCall?: boolean; owner: string; name: string; location: PortAdapterLocation }

export type UnknownFact = ReturnType<typeof sourceLocation> & {
  reason: string; owner?: string; name?: string; reasonDetail?: string; targetId?: string; dependency?: string;
  repositoryOwner?: PortAdapterSymbol["repositoryOwner"];
};
