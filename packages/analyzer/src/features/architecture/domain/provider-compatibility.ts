interface Provider {
  name: string;
  project?: string;
  workspaceId?: string;
  status?: string;
  compatible?: boolean | null;
  version?: string | null;
  requiredRange?: string | null;
  error?: string | null;
  message?: string;
}

/** Return an actionable problem for provider metadata that prevents execution. */
export function providerCompatibilityIssue(
  toolchain: { providers?: readonly Provider[] } | null | undefined, name: string,
  project?: string | { id?: string; path?: string },
): string | null {
  const providerName = String(name ?? "").toLowerCase();
  const providers: readonly Provider[] = Array.isArray(toolchain?.providers) ? toolchain.providers : [];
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
