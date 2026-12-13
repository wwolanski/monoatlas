import fs from "node:fs";
import path from "node:path";

import type { CliOptions, CliResult } from "#cli/cli-contract.types.js";
import type { OutputOptions } from "#cli/output-options.types.js";
import { analysisOverview } from "#cli/presentation/diagnostics.js";
import { discoveryOverview } from "#cli/presentation/discovery-overview.js";
import { isRecord, jsonView, outputBytes } from "#cli/presentation/json-view.js";

export function resolveReportPath(root: string, filename: string): string {
  const absolute = path.resolve(root, filename);
  const directory = fs.realpathSync(path.dirname(absolute));
  return path.join(directory, path.basename(absolute));
}

export function relativeReportPath(target: string, directory: string): string | undefined {
  const relative = path.relative(fs.realpathSync(directory), target);
  if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`)) {
    return relative.split(path.sep).join("/");
  }
}

function newReportPath(root: string, filename: string) {
  const target = resolveReportPath(root, filename);
  const directory = path.dirname(target);
  if (!fs.statSync(directory).isDirectory()) throw new Error(`--output requires an existing parent directory: ${directory}`);
  if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error(`--output requires a new file: ${target}`);
  fs.accessSync(directory, fs.constants.W_OK | fs.constants.X_OK);
  return target;
}

function saveReport(target: string, source: unknown) {
  const json = JSON.stringify(source) + "\n";
  const staging = fs.mkdtempSync(path.join(path.dirname(target), ".monoatlas-report-"));
  try {
    const file = path.join(staging, "report.json");
    fs.writeFileSync(file, json, { flag: "wx", mode: 0o600 });
    // Publish the completed file exclusively, including if someone claimed the path after preflight.
    try {
      fs.linkSync(file, target);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && typeof error.code === "string") || !["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes(error.code)) throw error;
      fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function overview(command: string, source: unknown) {
  if (!isRecord(source)) return;
  if (source?.apiVersion === "monoatlas.analysis/v2") return analysisOverview(source);
  if (command === "inspect-rule" && isRecord(source.rule)) {
    const { id, code, summary, description, reason, fix } = source.rule;
    return { id: id ?? code, summary: summary ?? description, reason, fix };
  }
  return discoveryOverview(command, source);
}

export function createCommandOutput({ root, command, output, write, writeOutput }: {
  root: string;
  command: string;
  output: OutputOptions;
  write: (message: string) => void;
  writeOutput?: CliOptions["writeOutput"];
}): {
  target?: string;
  write: ((message: string) => void) & { json(value: unknown): void };
  writeOutput: NonNullable<CliOptions["writeOutput"]>;
  finish(result: CliResult): void;
} {
  const target = output.output && newReportPath(root, output.output);
  const completeCheck = command === "check";
  let bytesLeft = outputBytes;
  let linesLeft = 100;
  let omitted = false;
  let hasJson = false;
  let source: unknown;
  function textChunk(message: string, sink: (message: string) => void) {
    const text = String(message);
    if (output.full || completeCheck || !text) { sink(text); return; }
    if (bytesLeft <= 0 || linesLeft <= 0) { omitted = true; return; }
    let chunk = text.slice(0, bytesLeft);
    if (Buffer.byteLength(chunk) > bytesLeft) chunk = Buffer.from(chunk).subarray(0, bytesLeft).toString("utf8");
    const lines = chunk.split("\n");
    if (lines.length > linesLeft) chunk = lines.slice(0, linesLeft).join("\n");
    omitted ||= chunk.length < text.length;
    bytesLeft -= Buffer.byteLength(chunk) + 1;
    linesLeft -= Math.min(linesLeft, lines.length);
    sink(chunk);
  }
  const line = (message: string) => textChunk(message, write);
  line.json = (value: unknown) => {
    source = value;
    hasJson = true;
  };
  return {
    target,
    write: line,
    writeOutput: (message: string, stream: "stdout" | "stderr") => textChunk(message, (chunk) => {
      if (writeOutput) writeOutput(chunk, stream);
      else (stream === "stderr" ? process.stderr : process.stdout).write(chunk);
    }),
    finish(result: CliResult) {
      if (target) {
        if (!hasJson) throw new Error(`No JSON result available for ${command}`);
        const status = isRecord(source) && typeof source.status === "string" ? source.status : undefined;
        try {
          saveReport(target, source);
        } catch (error) {
          throw new Error(`Command ${command} finished (${status ?? (result.ok ? "succeeded" : "failed")}). Could not save --output ${target}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
        write(JSON.stringify({ apiVersion: "monoatlas.output-file/v1", command, path: target,
          ok: result.ok, status, hint: "Use matlas report FILE to browse the saved result." }));
      } else if (hasJson) {
        const summarize = (value: unknown) => command === "report" ? undefined : overview(command, value);
        const paged = output.select !== undefined || output.offset !== undefined || output.limit !== undefined;
        const defaultView = completeCheck ? { full: true } : {};
        let view;
        try {
          view = jsonView(source, paged || output.full ? output : defaultView, command, summarize);
        } catch (error) {
          // An error result may have a different shape from the successful response.
          if (result.ok || !(error instanceof Error && "code" in error) || error.code !== "UNKNOWN_JSON_POINTER") throw error;
          view = jsonView(source, defaultView, command, summarize);
        }
        write(view);
      } else if (omitted) {
        write(`Output limited. Command ${result.ok ? "succeeded" : "failed"}. See matlas help output for field selection and complete reports.`);
      }
    },
  };
}
