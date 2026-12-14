import type { ResolverContext, Settings } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";

/** Minimal style inventory data needed to resolve one imported resource. */
interface StyleImportInventory {
  root: string;
  source: string;
  applicationRoot: string;
  files: ReadonlyMap<string, string>;
  resolverContext: ResolverContext;
}

interface StyleImportRequest {
  specifier: string;
  kind: string;
}

interface ResolvedStyleImport {
  file: string;
  target: string | null;
  external: boolean;
  resourceQuery: boolean;
  resolved: boolean;
}

/** Resolve a style, HTML, or script dependency with the shared module policy. */
export interface StyleImportResolver {
  <T extends StyleImportRequest>(
    config: Settings,
    inventory: StyleImportInventory,
    file: string,
    imported: T,
  ): T & ResolvedStyleImport;
}
