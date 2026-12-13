export function collectProjectionBaseline(): {
  apiVersion: "monoatlas.projection-baseline/v1";
  catalogFingerprint: string;
  seedEntryFields: string[];
  seeds: Record<string, { fingerprint: string; entries: unknown[][]; projectionSha256: string }>;
  plans: Record<string, { originalIdVerified: boolean; plan: { id: string; status: string } }>;
};
