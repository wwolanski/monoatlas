import { createWriteStream } from "node:fs";

import type { RunRecord } from "./run-manager.types.ts";

type CapturedOutput = RunRecord["stdout"];
const MAX_OUTPUT_TAIL_BYTES = 128 * 1024;

export function outputRecord(file: string): CapturedOutput {
  const output: CapturedOutput = {
    file,
    stream: createWriteStream(file, { flags: "wx" }),
    tail: Buffer.alloc(0),
    bytes: 0,
    fileBytes: 0,
    truncated: false,
    fileTruncated: false,
  };
  output.stream.on("error", (error: Error) => { output.error = error.message; });
  return output;
}

export function capture(output: CapturedOutput, chunk: Buffer, maxOutputFileBytes: number): boolean {
  output.bytes += chunk.length;
  const remaining = maxOutputFileBytes - output.fileBytes;
  if (remaining > 0) {
    const saved = chunk.subarray(0, remaining);
    output.stream.write(saved);
    output.fileBytes += saved.length;
  }
  const combined = Buffer.concat([output.tail, chunk]);
  if (combined.length > MAX_OUTPUT_TAIL_BYTES) {
    output.truncated = true;
    output.tail = combined.subarray(combined.length - MAX_OUTPUT_TAIL_BYTES);
  } else {
    output.tail = combined;
  }
  if (output.bytes > output.fileBytes) {
    output.truncated = true;
    output.fileTruncated = true;
  }
  return output.fileTruncated;
}

export function endOutput(output: CapturedOutput): Promise<void> {
  if (output.stream.closed) return Promise.resolve();
  return new Promise((resolvePromise) => {
    output.stream.once("close", resolvePromise);
    output.stream.end();
  });
}
