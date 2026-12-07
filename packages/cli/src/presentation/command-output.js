import fs from "node:fs";
import path from "node:path";

import { analysisOverview } from "#cli/presentation/diagnostics.js";
import { discoveryOverview } from "#cli/presentation/discovery-overview.js";
import { jsonView, outputBytes } from "#cli/presentation/json-view.js";

export function resolveReportPath(root, filename) {
  const absolute = path.resolve(root, filename);
  const directory = fs.realpathSync(path.dirname(absolute));
  return path.join(directory, path.basename(absolute));
}

export function relativeReportPath(target, directory) {
  const relative = path.relative(fs.realpathSync(directory), target);
  if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`)) {
    return relative.split(path.sep).join("/");
  }
}

function newReportPath(root, filename) {
  const target = resolveReportPath(root, filename);
  const directory = path.dirname(target);
  if (!fs.statSync(directory).isDirectory()) throw new Error(`--output requires an existing parent directory: ${directory}`);
  if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error(`--output requires a new file: ${target}`);
  fs.accessSync(directory, fs.constants.W_OK | fs.constants.X_OK);
  return target;
}

function saveReport(target, source) {
  const json = JSON.stringify(source) + "\n";
  const staging = fs.mkdtempSync(path.join(path.dirname(target), ".repoatlas-report-"));
  try {
    const file = path.join(staging, "report.json");
    fs.writeFileSync(file, json, { flag: "wx", mode: 0o600 });
    // Publish the completed file exclusively, including if someone claimed the path after preflight.
    try {
      fs.linkSync(file, target);
    } catch (error) {
      if (!["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes(error.code)) throw error;
      fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function overview(command, source) {
  if (source?.apiVersion === "repoatlas.analysis/v2") return analysisOverview(source);
  if (command === "inspect-rule" && source?.rule) {
    const { id, code, summary, description, reason, fix } = source.rule;
    return { id: id ?? code, summary: summary ?? description, reason, fix };
  }
  return discoveryOverview(command, source);
}

export function createCommandOutput({ root, command, output, write, writeOutput }) {
  const target = output.output && newReportPath(root, output.output);
  const completeCheck = command === "check";
  let bytesLeft = outputBytes;
  let linesLeft = 100;
  let omitted = false;
  let hasJson = false;
  let source;
  function textChunk(message, sink) {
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
  const line = (message) => textChunk(message, write);
  line.json = (value) => {
    source = value;
    hasJson = true;
  };
  return {
    target,
    write: line,
    writeOutput: (message, stream) => textChunk(message, (chunk) => {
      if (writeOutput) writeOutput(chunk, stream);
      else (stream === "stderr" ? process.stderr : process.stdout).write(chunk);
    }),
    finish(result) {
      if (target) {
        if (!hasJson) throw new Error(`No JSON result available for ${command}`);
        try {
          saveReport(target, source);
        } catch (error) {
          throw new Error(`Command ${command} finished (${source?.status ?? (result.ok ? "succeeded" : "failed")}). Could not save --output ${target}: ${error.message}`, { cause: error });
        }
        write(JSON.stringify({ apiVersion: "repoatlas.output-file/v1", command, path: target,
          ok: result.ok, status: source?.status, hint: "Use repoatlas report FILE to browse the saved result." }));
      } else if (hasJson) {
        const summarize = (value) => command === "report" ? undefined : overview(command, value);
        const paged = output.select !== undefined || output.offset !== undefined || output.limit !== undefined;
        const defaultView = completeCheck ? { full: true } : {};
        let view;
        try {
          view = jsonView(source, paged || output.full ? output : defaultView, command, summarize);
        } catch (error) {
          // An error result may have a different shape from the successful response.
          if (result.ok || error.code !== "UNKNOWN_JSON_POINTER") throw error;
          view = jsonView(source, defaultView, command, summarize);
        }
        write(view);
      } else if (omitted) {
        write(`Output limited. Command ${result.ok ? "succeeded" : "failed"}. See repoatlas help output for field selection and complete reports.`);
      }
    },
  };
}
