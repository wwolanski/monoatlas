/** Dispatch a validated worker request to the selected workspace operation. */
export type RunProviderPort<Context, Result> = (id: string, context: Context) => Promise<Result>;
