export interface StyleIntegrityScope { owner: string; paths: readonly string[]; excludedPaths?: readonly string[] }
export interface StyleIntegrityContract {
  owner: string; kind: 'attribute' | 'custom-property' | 'container'; name: string;
  origin?: { kind: 'decision' | 'external'; owner: string; id: 'ui-dom-contracts'; entry?: { section: 'definitions' | 'external'; index: number }; file?: string; path?: readonly (string | number)[] };
  paths: readonly string[]; excludedPaths?: readonly string[]; affects: readonly StyleIntegrityScope[];
  consumers: readonly StyleIntegrityScope[]; writers: readonly StyleIntegrityScope[];
}
