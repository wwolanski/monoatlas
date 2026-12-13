export type ProviderOperation<Context, Result> = (context: Context) => Result | Promise<Result>;

export type WorkspaceProviders<Context, Result> = Partial<Record<
  "runTools" | "runClients" | "runServers" | "runSystem" | "runTesting" | "runTypecheckProject",
  ProviderOperation<Context, Result>
>>;
