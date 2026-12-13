import { type ImportBoundaryPolicy, importBoundaryPolicyCatalog, validateImportBoundaryCatalog } from "#src/features/architecture/index.js";

type Messages = Record<string, { code: string; message: string }>;

function registryMessage(messages: Messages | undefined, ruleId: string) {
  for (const message of Object.values(messages ?? {})) {
    if (message?.code === ruleId && typeof message.message === "string") return message.message;
  }
  throw new TypeError(`No registry message is registered for import-boundary policy ${ruleId}.`);
}

function fromSelector(policy: ImportBoundaryPolicy, entrypoint?: string) {
  if (policy.from.includes("*")) return undefined;
  return {
    element: {
      type: policy.from.length === 1 ? policy.from[0] : policy.from,
      ...(policy.fromPublicApi ? { fileInternalPath: entrypoint } : {}),
    },
  };
}

function toSelector(policy: ImportBoundaryPolicy) {
  if (policy.to.includes("test-only")) return { file: { categories: "test-only" } };
  return {
    element: {
      type: policy.to.length === 1 ? policy.to[0] : policy.to,
      ...(policy.owner
        ? { captured: { feature: policy.owner === "same-feature" ? "{{from.element.captured.feature}}" : "!{{from.element.captured.feature}}" } }
        : {}),
    },
  };
}

function compilePolicy(policy: ImportBoundaryPolicy, message: string, entrypoint?: string) {
  const from = fromSelector(policy, entrypoint);
  const compiled = {
    ...(from ? { from } : {}),
    ...(policy.dependencyKind === "export" ? { dependency: { nodeKind: "export" } } : {}),
    disallow: { to: toSelector(policy) },
    message,
    monoatlasRuleId: policy.ruleId,
  };
  return compiled;
}

/** Read the compiled policy identity as structured metadata, before formatting. */
export function getImportBoundaryPolicyRuleId(policy: unknown): string | null {
  return policy && typeof policy === "object" && "monoatlasRuleId" in policy && typeof policy.monoatlasRuleId === "string"
    ? policy.monoatlasRuleId : null;
}

/** Attach a public identity to a provider policy created outside the catalog compiler. */
export function identifyImportBoundaryPolicy<T extends object>(policy: T, ruleId: string): T & { monoatlasRuleId: string; } {
  if (!policy || typeof policy !== "object" || typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("An import-boundary policy and public rule ID are required.");
  }
  return Object.assign(policy, { monoatlasRuleId: ruleId });
}

/** Compile canonical role policies to eslint-plugin-boundaries selectors. */
export function createImportBoundaryPolicies({
  profile = false,
  messages,
  publicEntrypoints = [],
}: { profile?: boolean; messages?: Messages; publicEntrypoints?: readonly string[] } = {}): ReturnType<typeof compilePolicy>[] {
  if (typeof profile !== "boolean") throw new TypeError("profile must be a boolean.");
  if (!Array.isArray(publicEntrypoints) || publicEntrypoints.some((entrypoint) => typeof entrypoint !== "string" || entrypoint.trim() === "")) {
    throw new TypeError("publicEntrypoints must be an array of non-empty paths.");
  }
  validateImportBoundaryCatalog();
  return importBoundaryPolicyCatalog.policies.flatMap((policy: ImportBoundaryPolicy) => {
    if (policy.profileOnly && !profile) return [];
    const message = registryMessage(messages, policy.ruleId);
    if (policy.fromPublicApi) {
      return publicEntrypoints.map((entrypoint: string) => compilePolicy(policy, message, entrypoint));
    }
    return [compilePolicy(policy, message)];
  });
}
