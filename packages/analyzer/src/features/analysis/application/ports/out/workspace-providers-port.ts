export type ProviderOperation<Context, Result> = (context: Context) => Result | Promise<Result>;

export type WorkspaceProviders<Context, Result> = Partial<Record<
  "runTools" | "runClients" | "runServers" | "runSystem" | "runTesting" | "runTypecheckProject",
  ProviderOperation<Context, Result>
>>;

/** Preserve dispatch order and omit providers that composition did not supply. */
export function workspaceProviders<Context, Result>({
  runTools, runClients, runServers, runSystem,
}: WorkspaceProviders<Context, Result>): [string, ProviderOperation<Context, Result>][] {
  type Entry = [string, ProviderOperation<Context, Result>];
  const entries: [string, Entry[1] | undefined][] = [
    ["tools", runTools],
    ["clients", runClients],
    ["servers", runServers],
    ["system", runSystem],
  ];
  return entries.filter((entry): entry is Entry => typeof entry[1] === "function");
}
