/**
 * Operations supplied by composition. Each accepts a scoped workspace context
 * and returns the findings and execution records for its provider.
 */
export function workspaceProviders({ runTools, runClients, runServers, runSystem }) {
  return [
    ["tools", runTools],
    ["clients", runClients],
    ["servers", runServers],
    ["system", runSystem],
  ].filter(([, run]) => typeof run === "function");
}
