import type { ProviderOperation, WorkspaceProviders } from "#src/features/analysis/application/ports/out/workspace-providers-port.types.js";
/** Preserve dispatch order and omit providers that composition did not supply. */
export function workspaceProviders<Context, Result>({
  runTools, runClients, runServers, runSystem,
}: Pick<WorkspaceProviders<Context, Result>, "runTools" | "runClients" | "runServers" | "runSystem">): [string, ProviderOperation<Context, Result>][] {
  type Entry = [string, ProviderOperation<Context, Result>];
  const entries: [string, Entry[1] | undefined][] = [
    ["tools", runTools],
    ["clients", runClients],
    ["servers", runServers],
    ["system", runSystem],
  ];
  return entries.filter((entry): entry is Entry => typeof entry[1] === "function");
}
