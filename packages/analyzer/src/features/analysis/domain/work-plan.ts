interface Job {
  id: string;
  context: {
    job?: { projectId: string };
    ownerWorkspaceIds?: string[];
    clientPart?: string;
    toolPart?: string;
  };
}

export interface WorkIdentity {
  workId: string;
  inputDigest: string;
  ordinal: number;
  provider: string;
  owners: readonly string[];
  part: string | null;
  project: string | null;
}

/** Physical identity keeps dispatch order. Reusable inputs omit the run and queue ordinal. */
export function identifyWork(jobs: Job[], fingerprint: string, digest: (value: string) => string): readonly WorkIdentity[] {
  const identities = new Set<string>();
  return Object.freeze(jobs.map(({ id, context }, ordinal): WorkIdentity => {
    const owners = Object.freeze([...(context.ownerWorkspaceIds ?? [])]);
    if (new Set(owners).size !== owners.length) throw new Error("Duplicate workspace in provider batch.");
    const part = context.toolPart ?? context.clientPart ?? null;
    const project = context.job?.projectId ?? null;
    const inputDigest = digest(JSON.stringify([1, fingerprint, id, owners, part, project]));
    if (identities.has(inputDigest)) throw new Error("Duplicate provider invocation.");
    identities.add(inputDigest);
    return Object.freeze({ workId: `W${ordinal + 1}`, ordinal, provider: id, owners, part, project, inputDigest });
  }));
}
