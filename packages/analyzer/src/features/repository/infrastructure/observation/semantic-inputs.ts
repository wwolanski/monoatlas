import { createHash } from "node:crypto";
import path from "node:path";

import ts from "typescript";

export function semanticDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Capture the actual compiler reads and resolution probes, including misses. */
export function semanticInputs(): { system: typeof ts.sys; paths: Set<string>; fingerprint: () => string; current: () => boolean } {
  const observations = new Map<string, { digest: string; read: () => unknown }>();
  const paths = new Set<string>();
  let stable = true;
  function observe<T>(operation: string, args: unknown[], read: () => T): T {
    const result = read();
    const key = JSON.stringify([operation, ...args]);
    const digest = semanticDigest(JSON.stringify(result) ?? "undefined");
    const previous = observations.get(key);
    if (previous && previous.digest !== digest) stable = false;
    observations.set(key, { digest, read });
    return result;
  }
  const system: typeof ts.sys = {
    ...ts.sys,
    readFile(filename, encoding) {
      paths.add(path.resolve(filename));
      return observe("readFile", [filename, encoding], () => ts.sys.readFile(filename, encoding));
    },
    fileExists: (filename) => observe("fileExists", [filename], () => ts.sys.fileExists(filename)),
    directoryExists: (directory) => observe("directoryExists", [directory], () => ts.sys.directoryExists(directory)),
    realpath: (filename) => observe("realpath", [filename], () => ts.sys.realpath?.(filename) ?? filename),
    getDirectories: (directory) => observe("getDirectories", [directory], () => ts.sys.getDirectories(directory)),
    readDirectory: (...args) => observe("readDirectory", args, () => ts.sys.readDirectory(...args)),
  };
  return {
    system, paths,
    fingerprint: () => semanticDigest(JSON.stringify([...observations].map(([key, { digest }]) => [key, digest]).sort())),
    current: () => {
      try {
        return stable && [...observations.values()].every(({ digest, read }) =>
          digest === semanticDigest(JSON.stringify(read()) ?? "undefined"));
      } catch {
        return false;
      }
    },
  };
}
