import { createHash } from "node:crypto";
import path from "node:path";

import ts from "typescript";

import type { ObservedProbe, Operation, Probe, SemanticInputs, SemanticProbes } from "#src/features/repository/infrastructure/observation/semantic-inputs.types.js";

export function semanticDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function read(probe: Probe) {
  switch (probe[0]) {
    case "readFile": return ts.sys.readFile(probe[1], probe[2]);
    case "fileExists": return ts.sys.fileExists(probe[1]);
    case "directoryExists": return ts.sys.directoryExists(probe[1]);
    case "realpath": return ts.sys.realpath?.(probe[1]) ?? probe[1];
    case "getDirectories": return ts.sys.getDirectories(probe[1]);
    case "readDirectory": {
      const [, ...args] = probe;
      return ts.sys.readDirectory(...args);
    }
    default: throw new Error("Unrecognized compiler observation.");
  }
}

const resultDigest = (result: unknown) => semanticDigest(JSON.stringify(result) ?? "undefined");

export function currentSemanticProbes(probes: SemanticProbes): boolean {
  try {
    for (const { probe, digest } of probes.values()) if (digest !== resultDigest(read(probe))) return false;
    return true;
  } catch {
    return false;
  }
}

/** Capture the actual compiler reads and resolution probes, including misses.
 * Keep optional arguments intact for replay, including undefined vs null. */
export function semanticInputs(): SemanticInputs {
  const observations: SemanticProbes = new Map();
  const paths = new Set<string>();
  let stable = true;
  function record(key: string, entry: ObservedProbe) {
    const previous = observations.get(key);
    if (previous && previous.digest !== entry.digest) stable = false;
    observations.set(key, entry);
    if (entry.probe[0] === "readFile") paths.add(path.resolve(entry.probe[1]));
  }
  function observe<K extends Operation>(probe: Probe & [K, ...unknown[]]): ReturnType<NonNullable<typeof ts.sys[K]>> {
    const result = read(probe);
    record(JSON.stringify(probe), { probe, digest: resultDigest(result) });
    return result as ReturnType<NonNullable<typeof ts.sys[K]>>;
  }
  const system: typeof ts.sys = {
    ...ts.sys,
    readFile: (filename, encoding) => observe(["readFile", filename, encoding]),
    fileExists: (filename) => observe(["fileExists", filename]),
    directoryExists: (directory) => observe(["directoryExists", directory]),
    realpath: (filename) => observe(["realpath", filename]),
    getDirectories: (directory) => observe(["getDirectories", directory]),
    readDirectory: (...args) => observe(["readDirectory", ...args]),
  };
  return {
    system, paths, observations,
    stable: () => stable,
    merge(probes: SemanticProbes, consistent = true) {
      if (!consistent) stable = false;
      for (const [key, entry] of probes) record(key, entry);
    },
    fingerprint: () => semanticDigest(JSON.stringify([...observations].map(([key, { digest }]) => [key, digest]).sort())),
    current: () => stable && currentSemanticProbes(observations),
  };
}
