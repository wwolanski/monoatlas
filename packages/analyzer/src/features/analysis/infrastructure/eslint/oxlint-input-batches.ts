import path from "node:path";

/** Match one absolute path in our out-of-tree Oxlint config. */
export function oxlintFilePattern(file: string): string {
  return file.split(path.sep).join("/").replace(/[\\{}[\]*?!()]/gu, "\\$&");
}

/** Keep exact file arguments below the process launch limit, including quoting. */
export function* oxlintInputBatches<T>(entries: Iterable<T>, filenameFor: (entry: T) => string = (entry) => String(entry)): Generator<T[]> {
  const limit = process.platform === "win32" ? 20_000 : 96_000;
  let batch = [];
  let size = 0;
  for (const entry of entries) {
    const bytes = Buffer.byteLength(filenameFor(entry)) + 3;
    if (size + bytes > limit && batch.length) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(entry);
    size += bytes;
  }
  if (batch.length) yield batch;
}
