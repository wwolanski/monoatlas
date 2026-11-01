/** Return an actionable problem for provider metadata that prevents execution. */
export function providerCompatibilityIssue(toolchain, name, project) {
  const providerName = String(name ?? "").toLowerCase();
  const providers = Array.isArray(toolchain?.providers) ? toolchain.providers : [];
  const projectId = typeof project === "string" ? project : project?.id ?? project?.path;
  const provider = providers.find((entry) => String(entry?.name ?? "").toLowerCase() === providerName &&
    (projectId === undefined || entry.project === projectId || entry.workspaceId === projectId));
  if (!provider) return null;

  if (provider.status === "unavailable") {
    const detail = provider.error ?? provider.message;
    return `${providerName} provider is unavailable${detail ? `: ${detail}` : "."}`;
  }
  if (provider.compatible === false) {
    const version = provider.version ? ` ${provider.version}` : "";
    const range = provider.requiredRange ? `; supported range is ${provider.requiredRange}` : "";
    return `${providerName}${version} is incompatible${range}.`;
  }
  return null;
}
