import type { version, providers } from "#src/features/analysis/domain/provider-protocol.js";

type Provider = typeof providers[number];

export type Data = Record<string, unknown>;

export interface Identity {
  version: typeof version;
  runId: string;
  workId: string;
  attempt: number;
  inputDigest: string;
  id: Provider;
}

export interface ProviderRequest extends Identity {
  type: "run";
  context: Data;
  workerMemoryMb: number;
}

interface Metrics {
  name: Provider;
  cpuUserMicros: number;
  cpuSystemMicros: number;
  maxRssKiB: number;
  durationMs: number;
}

export type ProviderProtocolReply = Identity & { type: "result"; performance: Metrics } & (
  | { ok: true; output: Data }
  | { ok: false; error: { code: string; message: string } }
);
