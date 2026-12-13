import type { RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.types.js";

export interface ObservedEntry { source: string; capabilities: readonly string[]; kind: string }

interface ObservedContract { kind: string; distribution: string; entries: Readonly<Record<string, ObservedEntry>> }

export interface ContractOwner {
  capabilities?: readonly string[];
  packageContract?: ObservedContract | null;
  contract?: ObservedContract | null;
  packagePolicy?: { enabled?: boolean } | null;
  policy?: { enabled?: boolean } | null;
}

export interface Owner { kind?: string; packageId?: string; applicationId?: string; workspaceId?: string }

export interface ContractNode extends ContractOwner {
  id: string;
  root?: string;
  owner?: Owner | null;
  managed?: boolean;
  manifest?: { name?: string; exports?: unknown; devDependencies?: object; dependencies?: object; peerDependencies?: object; optionalDependencies?: object } | null;
  manifestPath?: string | null;
}

export interface Site { path?: string | null; line?: number; column?: number; conditions?: readonly string[] }

export interface ContractEdge extends Site {
  path: string; specifier?: string; status: string; fromWorkspaceId?: string; toWorkspaceId?: string | null;
  sourceTarget?: string | null; target?: string | null; packageName?: string | null; host?: string;
  testOnly?: boolean; asset?: boolean; runtime?: string; runtimeReason?: string; reason?: string; installedVersion?: string | null;
}

export interface Step extends Site { specifier?: string; target?: string | null; externalContract?: object }

export interface EntryFact {
  workspaceId: string; key: string; host: string; resolverHost?: string; status: string; reason?: string;
  sourceTarget?: string | null; target?: string | null; explicitSource?: string | null;
  entry?: { sourceTarget?: string | null; source?: string };
}

interface Root { workspaceId: string; path: string; owner?: Owner | null; host?: string }

export interface PublicExport { workspaceId: string; key: string; manifestKey?: string; firstProductionImport?: ContractEdge }

export interface Finding extends Site {
  ruleId: string; path: string; details: string; chain?: readonly Step[]; packageName?: string; exportKey?: string;
}

export interface UnknownFact {
  rule: string; workspaceId: string; host?: string; reason: string; path?: string; owner?: Owner | null;
  chain?: Step[]; entry?: string; exportKey?: string;
}

export interface ContractGraph {
  nodes: readonly ContractNode[];
  edges: readonly ContractEdge[];
  externalPackages?: RepositoryModelConfig["externalPackages"];
  packageContractFacts?: {
    entries?: readonly EntryFact[];
    declarationEntries?: readonly EntryFact[];
    publicExports?: readonly PublicExport[];
    testOnlyPaths?: readonly string[];
    browserRoots?: readonly Root[];
    productionRoots?: readonly (Root & { host: string })[];
    typeLeaks?: readonly (Site & { workspaceId: string; host: string; packageName: string; symbol: string })[];
    declarationEdges?: readonly (Site & { surfaceWorkspaceId: string; workspaceId: string; host: string; packageName?: string;
      specifier?: string; chain?: Step[]; status?: string; kind?: string })[];
    findings?: readonly Finding[];
    unknown?: readonly UnknownFact[];
  };
}
