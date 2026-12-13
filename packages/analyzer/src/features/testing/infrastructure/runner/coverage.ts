import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { minimatch } from "minimatch";
import v8ToIstanbul from "v8-to-istanbul";

import type { TestingSuiteDeclaration } from "#src/features/architecture/index.js";
import type { RunnerFingerprint } from "#src/features/testing/application/ports/out/test-runner-port.js";

interface V8Function {
  functionName: string;
  isBlockCoverage: boolean;
  ranges: { startOffset: number; endOffset: number; count: number }[];
}
export interface IstanbulFile {
  s: Record<string, number>;
  f: Record<string, number>;
  b: Record<string, number[]>;
  statementMap: Record<string, { start: { line: number } }>;
  inputSourceMap?: { version?: number };
  sourceMap?: { version?: number };
}


const count = (values: number[]) => {
  const all = values.flat(Infinity);
  return { covered: all.filter((value) => value > 0).length, total: all.length };
};

function fileMetrics(file: string, raw: IstanbulFile, source: string | null) {
  const statementHits = Object.values(raw.s ?? {});
  const functionHits = Object.values(raw.f ?? {});
  const branchHits = Object.values(raw.b ?? {}).flat();
  const lineHits = new Map<number, number>();
  for (const [id, location] of Object.entries(raw.statementMap ?? {})) {
    const line = location.start?.line;
    if (!Number.isInteger(line)) continue;
    lineHits.set(line, Math.max(lineHits.get(line) ?? 0, Number(raw.s?.[id] ?? 0)));
  }
  const lines = { covered: [...lineHits.values()].filter((value) => value > 0).length, total: lineHits.size };
  const statements = count(statementHits);
  const functions = count(functionHits);
  const branches = count(branchHits);
  return { path: file.split(path.sep).join("/"), lines, statements, functions, branches,
    sourceHash: source === null ? null : crypto.createHash("sha256").update(source).digest("hex"),
    sourceMapVersion: raw.inputSourceMap?.version ?? raw.sourceMap?.version ?? null,
    hits: { lines: Object.fromEntries([...lineHits].sort(([left], [right]) => left - right)),
      statements: raw.s ?? {}, functions: raw.f ?? {}, branches: raw.b ?? {} },
  };
}

type CoverageReport =
  | { status: "missing"; reason: string; limitations?: string[] }
  | { status: "observed"; format: "istanbul-json" | "v8-to-istanbul"; files: ReturnType<typeof fileMetrics>[];
      fingerprint: RunnerFingerprint | null; limitations?: string[] };

export async function normalizeIstanbulCoverage(raw: Record<string, IstanbulFile> | undefined | null, root: string, fingerprint: RunnerFingerprint | null): Promise<CoverageReport> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { status: "missing", reason: "No Istanbul coverage report was produced." };
  const files = [];
  for (const [filename, coverage] of Object.entries(raw)) {
    const absolute = path.resolve(root, filename);
    let source = null;
    try { source = await fs.readFile(absolute, "utf8"); } catch { /* unresolved source maps remain explicit */ }
    files.push(fileMetrics(path.relative(root, absolute), coverage, source));
  }
  if (!files.length) return { status: "missing", reason: "Istanbul coverage report contains no source files." };
  return { status: "observed", format: "istanbul-json", files, fingerprint: fingerprint ?? null };
}

const EXCLUDED_DIRECTORIES = new Set(["node_modules", ".git", "coverage", "dist", "test-results", "playwright-report"]);
const COVERABLE_SOURCE = /\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i;
const relativePath = (root: string, filename: string) => path.relative(root, filename).split(path.sep).join("/");
const inside = (root: string, filename: string) => {
  const relative = path.relative(root, filename);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

async function declaredCoverageFiles(root: string, include: readonly string[], exclude: readonly string[]) {
  if (!include.length) return [];
  const files: string[] = [];
  async function visit(directory: string) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || (entry.isDirectory() && EXCLUDED_DIRECTORIES.has(entry.name))) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.isFile() && COVERABLE_SOURCE.test(entry.name)) {
        const relative = relativePath(root, absolute);
        if (include.some((pattern) => minimatch(relative, pattern, { dot: true })) &&
            !exclude.some((pattern) => minimatch(relative, pattern, { dot: true }))) files.push(absolute);
      }
    }
  }
  await visit(root);
  return files.sort();
}

function mergeV8Functions(target: Map<string, V8Function>, incoming: V8Function[]) {
  for (const fn of incoming ?? []) {
    const key = `${fn.functionName}\0${fn.isBlockCoverage}\0${JSON.stringify(fn.ranges.map(({ startOffset, endOffset }) => [startOffset, endOffset]))}`;
    const existing = target.get(key);
    if (!existing) { target.set(key, structuredClone(fn)); continue; }
    fn.ranges.forEach((range, index) => { existing.ranges[index].count += range.count; });
  }
}

function emptyCoverage(source: string) {
  return [{ functionName: "(empty-report)", isBlockCoverage: true,
    ranges: [{ startOffset: 0, endOffset: source.length, count: 0 }] }];
}

export async function normalizeV8Coverage(directory: string, root: string, suite: TestingSuiteDeclaration, fingerprint: RunnerFingerprint | null): Promise<CoverageReport> {
  const rawFiles = new Map<string, Map<string, V8Function>>();
  try {
    for (const filename of await fs.readdir(directory)) {
      if (!filename.endsWith(".json")) continue;
      const report = JSON.parse(await fs.readFile(path.join(directory, filename), "utf8")) as {
        result?: { url?: string; functions: V8Function[] }[];
      };
      for (const script of report.result ?? []) {
        if (!script.url?.startsWith("file:")) continue;
        let absolute;
        try { absolute = path.resolve(fileURLToPath(script.url)); } catch { continue; }
        if (!inside(root, absolute) || !COVERABLE_SOURCE.test(absolute)) continue;
        const functions = rawFiles.get(absolute) ?? new Map<string, V8Function>();
        mergeV8Functions(functions, script.functions);
        rawFiles.set(absolute, functions);
      }
    }
  } catch (error) { return { status: "missing", reason: `Could not read Node V8 coverage data: ${error instanceof Error ? error.message : String(error)}` }; }

  const include = suite.coverage?.include ?? [];
  const exclude = (suite.coverage?.exclude ?? []).map(({ path: item }) => item);
  const declaredFiles = await declaredCoverageFiles(root, include, exclude);
  if (!declaredFiles.length && !rawFiles.size) return { status: "missing", reason: "Node produced no source coverage and no declared source files matched the coverage include set." };
  const candidates = declaredFiles.length ? declaredFiles : [...rawFiles.keys()];
  const converted = new Map<string, ReturnType<typeof fileMetrics>>();
  const limitations = [];
  for (const filename of candidates) {
    const source = await fs.readFile(filename, "utf8");
    const converter = v8ToIstanbul(filename, 0, { source });
    await converter.load();
    const functions = rawFiles.get(filename);
    if (functions?.size) converter.applyCoverage([...functions.values()]);
    else converter.applyCoverage(emptyCoverage(source));
    for (const [sourcePath, raw] of Object.entries(converter.toIstanbul())) {
      const absolute = path.resolve(sourcePath);
      if (!inside(root, absolute)) { limitations.push(`Coverage source-map target escaped repository root: ${sourcePath}.`); continue; }
      const relative = relativePath(root, absolute);
      if (include.length && !include.some((pattern) => minimatch(relative, pattern, { dot: true }))) continue;
      if (exclude.some((pattern) => minimatch(relative, pattern, { dot: true }))) continue;
      const mappedSource = await fs.readFile(absolute, "utf8").catch(() => null);
      const metrics = fileMetrics(relative, raw, mappedSource);
      metrics.sourceMapVersion = (converter as { rawSourceMap?: { sourcemap?: { version: number } } }).rawSourceMap?.sourcemap?.version ?? null;
      converted.set(relative, metrics);
    }
  }
  const files = [...converted.values()].sort((left, right) => left.path.localeCompare(right.path));
  if (!files.length) return { status: "missing", reason: "Node V8 coverage conversion produced no in-scope source files.", limitations };
  return { status: "observed", format: "v8-to-istanbul", files, fingerprint: fingerprint ?? null, limitations };
}

