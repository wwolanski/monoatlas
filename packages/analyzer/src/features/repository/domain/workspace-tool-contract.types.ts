export interface UnavailableProvider {
  workspaceId: string; name: string; project?: string; resolvedFrom?: string;
  version: null; status: "unavailable"; manifest: null; contentFingerprint: null;
  requiredRange: string | null; compatible: null; error: string;
}
