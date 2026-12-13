import type { PortAdapterGraph } from "#src/features/architecture/index.js";

export interface ServerContext {
  applicationId: string; workspaceId: string; unitId: string;
  publicEntry?: string | null;
  boundaries: readonly {
    nodeId: string; path: string; role: string; direction?: string;
    responsibility?: string; provenance?: PortAdapterGraph["boundaries"][number]["provenance"];
  }[];
}
