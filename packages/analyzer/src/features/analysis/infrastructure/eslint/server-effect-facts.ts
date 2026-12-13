import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { AST_NODE_TYPES } from "@typescript-eslint/types";

import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { oxlintFilePattern, oxlintInputBatches } from "#src/features/analysis/infrastructure/eslint/oxlint-input-batches.js";
import {
  coreIoVisitors,
  processEnvironmentVisitors,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-io-visitors.js";
import type { Settings } from "#src/features/repository/resolver.js";
import { createImportOrigins, staticModuleSpecifier } from "#src/features/repository/typescript.js";

import type { TSESTree } from "@typescript-eslint/utils";
import type { Rule } from "eslint";

interface ServerEffectFact extends Record<string, unknown> {
  api?: string; kind?: string; processEnvironment?: boolean; directIo?: boolean;
  dependencyPackage?: string | null; dependencySpecifier?: string; dependencyPath?: string; dependencyForm?: "re-export";
}
interface EffectCapture { node: TSESTree.Node; fact: ServerEffectFact }
interface UnknownCapture { node?: TSESTree.Node | null; reason: string }
interface ObservationError { stage: "server-architecture"; field: string; message: string }
interface NativeEffects { effects: Array<{ line: number; column: number; fact: ServerEffectFact }>; unknown: Array<{ line?: number; reason: string }> }
interface OxlintDiagnostic { filename?: string; code?: string; severity?: string; message: string; labels?: Array<{ span?: { line?: number; column?: number } }> }
export interface Observation extends Record<string, unknown> { path: string; line: number; column: number; api?: string; kind?: string; processEnvironment?: true; directIo?: true;
  dependencyPackage?: string; dependencySpecifier?: string; dependencyPath?: string; dependencyForm?: "re-export" }
export interface UnknownObservation { path: string; line?: number; reason: string }
interface CollectServerEffectInput { root?: unknown; files?: unknown; settings?: Settings }

const slash = (value: string): string => value.replaceAll(path.sep, "/");
const require = createRequire(import.meta.url);
const oxlintAdapter = pathToFileURL(require.resolve("#src/features/analysis/infrastructure/eslint/server-effect-oxlint-plugin.js"));
function parseDiagnosticLabels(value: unknown): OxlintDiagnostic["labels"] {
  if (!Array.isArray(value)) return undefined;
  const rawLabels: unknown[] = value;
  return rawLabels.flatMap((label: unknown) => {
    if (!label || typeof label !== "object") return [];
    if (!("span" in label) || label.span === undefined) return [{}];
    const rawSpan: unknown = label.span;
    if (!rawSpan || typeof rawSpan !== "object") return [];
    const line = "line" in rawSpan && typeof rawSpan.line === "number" ? rawSpan.line : undefined;
    const column = "column" in rawSpan && typeof rawSpan.column === "number" ? rawSpan.column : undefined;
    return [{ span: { ...(line === undefined ? {} : { line }), ...(column === undefined ? {} : { column }) } }];
  });
}
const packageRoot = (specifier: string): string => {
  if (specifier.startsWith("node:")) return specifier.split("/")[0];
  const parts = specifier.split("/");
  return parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
};

export const serverEffectsRule = (effects: EffectCapture[], unknown: UnknownCapture[], filename: string, root: string, settings: Settings): Rule.RuleModule => ({
  meta: { schema: [] },
  create(context) {
    let currentNode: TSESTree.Node | null = null;
    const resolve = createImportOrigins(settings, root, {
      includeTypes: true,
      onUnresolved: ({ specifier, reason }) => unknown.push({
        node: currentNode,
        reason: `${specifier}: ${reason}`,
      }),
    });
    const dependencyVisitors = moduleDependencyVisitors((source) => {
      currentNode = source;
      const specifier = staticModuleSpecifier(source);
      if (specifier === null) {
        unknown.push({ node: source, reason: "The dependency address is not a static string." });
        return;
      }
      const parent = source.parent;
      if (!parent) {
        unknown.push({ node: source, reason: "The dependency node has no parent syntax node." });
        return;
      }
      const specifiers = parent.type === AST_NODE_TYPES.ImportDeclaration || parent.type === AST_NODE_TYPES.ExportNamedDeclaration ? parent.specifiers : [];
      const names = specifiers.length ? specifiers.map((item) =>
        item.type === AST_NODE_TYPES.ImportDefaultSpecifier ? "default"
          : item.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? "*"
            : "imported" in item ? item.imported.type === AST_NODE_TYPES.Identifier ? item.imported.name : item.imported.value
              : item.local.type === AST_NODE_TYPES.Identifier ? item.local.name : item.local.value) : ["*"];
      const origins = names.flatMap((name) => resolve(filename, specifier, name));
      // Origins are symbol-aware: adding the raw local specifier here would
      // incorrectly attribute every re-export in a barrel to each importer.
      const isReExport = parent.type === AST_NODE_TYPES.ExportNamedDeclaration || parent.type === AST_NODE_TYPES.ExportAllDeclaration;
      const facts = new Map<string, ServerEffectFact>();
      for (const origin of origins) {
        if (!origin.package && !origin.file) continue;
        const dependencyPath = origin.file && path.relative(root, origin.file).split(path.sep).join("/");
        const key = `${origin.package ?? ""}\0${dependencyPath ?? ""}`;
        facts.set(key, {
          dependencyPackage: origin.package ? packageRoot(origin.package) : null,
          dependencySpecifier: specifier,
          ...(dependencyPath ? { dependencyPath } : {}),
          ...(isReExport ? { dependencyForm: "re-export" } : {}),
        });
      }
      for (const fact of facts.values()) {
        effects.push({ node: isReExport ? parent : source, fact });
      }
    }, Object.create(context) as Parameters<typeof moduleDependencyVisitors>[1]);
    const coreContext = Object.create(context) as Parameters<typeof coreIoVisitors>[0];
    const listeners = [
      coreIoVisitors(coreContext,
        (node, fact) => effects.push({ node, fact: { ...fact } }),
        (node, reason) => unknown.push({ node, reason })),
      processEnvironmentVisitors(coreContext,
        (node, fact) => effects.push({ node, fact: { ...fact } })),
      dependencyVisitors,
      {
        ImportExpression(node: TSESTree.ImportExpression) {
        if (staticModuleSpecifier(node.source) === null) {
          unknown.push({ node, reason: "The dynamic import address is not a static string." });
        }
        },
      },
    ];
    type EventHandler = (...args: never[]) => void;
    const merged: Record<string, EventHandler> = {};
    for (const visitor of listeners) for (const [event, candidate] of Object.entries(visitor)) {
      if (typeof candidate !== "function") continue;
      const handler = candidate as EventHandler;
      const previous = merged[event];
      merged[event] = previous ? (...args) => { previous(...args); handler(...args); } : handler;
    }
    return merged as Rule.RuleListener;
  },
});

/** Collect bounded syntax-only Node I/O and process environment facts from repository files. */
export function collectServerEffectFacts({ root, files, settings = {} }: CollectServerEffectInput = {}): {
  effects: Observation[]; unknown: UnknownObservation[]; errors: ObservationError[];
} {
  const effects: Observation[] = [];
  const unknown: UnknownObservation[] = [];
  const errors: ObservationError[] = [];
  if (typeof root !== "string" || !Array.isArray(files)) {
    return { effects, unknown, errors: [{ stage: "server-architecture", field: "path", message: "A repository root and file path array are required." }] };
  }

  const pending: string[] = [];
  for (const file of files) {
    if (typeof file !== "string" || file.trim() === "") {
      errors.push({ stage: "server-architecture", field: "path", message: "A non-empty repository-relative file path is required." });
      continue;
    }
    try {
      fs.accessSync(path.resolve(root, file), fs.constants.R_OK);
    } catch (failure) {
      errors.push({ stage: "server-architecture", field: file, message: `Could not read source file: ${failure instanceof Error ? failure.message : String(failure)}` });
      continue;
    }

    pending.push(file);
  }

  const { results: nativeResults, errors: scannerErrors } = runServerEffectsOxlint({ root, files: pending, settings });
  errors.push(...scannerErrors);
  for (const file of pending) {
    const native = nativeResults.get(file);
    if (!native) continue;
    for (const { line, column, fact } of native.effects) {
    const row: Observation = { path: slash(file), line, column };
      if (Object.hasOwn(fact, "dependencySpecifier")) {
        if (typeof fact.dependencyPackage === "string") row.dependencyPackage = fact.dependencyPackage;
        if (typeof fact.dependencySpecifier === "string") row.dependencySpecifier = fact.dependencySpecifier;
        if (typeof fact.dependencyPath === "string") row.dependencyPath = slash(fact.dependencyPath);
        if (fact.dependencyForm === "re-export") row.dependencyForm = fact.dependencyForm;
      } else {
        if (typeof fact.api === "string") row.api = fact.api;
        if (typeof fact.kind === "string") row.kind = fact.kind;
        if (fact.processEnvironment) row.processEnvironment = true;
        else row.directIo = true;
      }
      effects.push(row);
    }
    for (const { line, reason } of native.unknown) {
      unknown.push({ path: slash(file), ...(Number.isInteger(line) ? { line } : {}), reason });
    }
  }
  return { effects, unknown, errors };
}

export function runServerEffectsOxlint({ root, files, settings = {} }: { root: string; files: string[]; settings?: Settings }): {
  results: Map<string, NativeEffects>; errors: ObservationError[];
} {
  const results = new Map<string, NativeEffects>();
  const errors: ObservationError[] = [];
  if (!files.length) return { results, errors };
  const filesByPath = Map.groupBy(files, (file) => path.resolve(root, file));
  const deadline = Date.now() + 120_000;
  for (const batch of oxlintInputBatches(filesByPath.keys())) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-effects-"));
    try {
      const plugin = path.join(directory, "plugin.mjs");
      const configFile = path.join(directory, "config.json");
      const requestFile = path.join(directory, "request.json");
      const metadataFile = path.join(directory, "metadata.json");
      const { resolverContext, ...serializableSettings } = settings;
      void resolverContext;
      fs.writeFileSync(requestFile, JSON.stringify({ root, files: batch, settings: serializableSettings }));
      fs.writeFileSync(plugin, `import { createServerEffectOxlintPlugin } from ${JSON.stringify(oxlintAdapter.href)};\nexport default await createServerEffectOxlintPlugin(new URL("./request.json", import.meta.url), new URL("./metadata.json", import.meta.url));\n`);
      fs.writeFileSync(configFile, JSON.stringify({
        plugins: ["typescript"],
        categories: { correctness: "off" },
        options: { respectEslintDisableDirectives: false },
        jsPlugins: [plugin],
        overrides: [{
          files: batch.map(oxlintFilePattern),
          rules: { "monoatlas-server-effects/collect": "warn" },
        }],
      }));

      const binary = path.join(path.dirname(require.resolve("oxlint/package.json")), "bin", "oxlint");
      const timeout = deadline - Date.now();
      if (timeout <= 0) throw new Error("Oxlint scanner exceeded the time limit.");
      const command = spawnSync(process.execPath, [binary, "--config", configFile, "--format", "json", "--threads", "1",
        "--no-ignore", "--disable-nested-config", "--", ...batch], {
        cwd: root, encoding: "utf8", timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
      });
      if (command.error || command.signal || command.status !== 0 && command.status !== 1) {
        const reason = command.error?.message ?? command.stderr?.trim() ?? `Oxlint exited with status ${command.status ?? command.signal ?? "unknown"}.`;
        errors.push({ stage: "server-architecture", field: "oxlint", message: `Oxlint scanner failed: ${reason}` });
        continue;
      }

      let output: unknown;
      try {
        output = JSON.parse(command.stdout || "{}");
      } catch (failure) {
        errors.push({ stage: "server-architecture", field: "oxlint", message: `Oxlint returned invalid JSON: ${failure instanceof Error ? failure.message : String(failure)}` });
        continue;
      }
      if (!output || typeof output !== "object" || !("diagnostics" in output) || !Array.isArray(output.diagnostics)) {
        errors.push({ stage: "server-architecture", field: "oxlint", message: "Oxlint returned no diagnostics array." });
        continue;
      }

      const expected = new Set<string>(batch);
      const failed = new Map<string, OxlintDiagnostic>();
      const rawDiagnostics: unknown[] = output.diagnostics;
      for (const diagnostic of rawDiagnostics) {
        if (!diagnostic || typeof diagnostic !== "object" || !("filename" in diagnostic) || typeof diagnostic.filename !== "string" ||
            !("message" in diagnostic) || typeof diagnostic.message !== "string") throw new Error("Oxlint returned an invalid diagnostic entry.");
        const absolute = path.resolve(root, diagnostic.filename);
        if (!expected.has(absolute)) throw new Error("Oxlint returned a diagnostic outside the requested source scope.");
        const labels = "labels" in diagnostic ? parseDiagnosticLabels(diagnostic.labels) : undefined;
        const typedDiagnostic: OxlintDiagnostic = {
          filename: diagnostic.filename,
          message: diagnostic.message,
          ...("code" in diagnostic && typeof diagnostic.code === "string" ? { code: diagnostic.code } : {}),
          ...("severity" in diagnostic && typeof diagnostic.severity === "string" ? { severity: diagnostic.severity } : {}),
          ...(labels === undefined ? {} : { labels }),
        };
        if (typedDiagnostic.severity === "error") failed.set(absolute, typedDiagnostic);
      }
      const parsedMetadata: unknown = JSON.parse(fs.readFileSync(metadataFile, "utf8"));
      if (!parsedMetadata || typeof parsedMetadata !== "object") throw new Error("Oxlint returned invalid server effect metadata.");
      const metadata = parsedMetadata as Record<string, NativeEffects>;
      const unexpected = Object.keys(metadata).filter((file) => !expected.has(file));
      if (unexpected.length) {
        errors.push({ stage: "server-architecture", field: "oxlint", message: `Oxlint returned facts outside the requested scope: ${unexpected.join(", ")}` });
        continue;
      }

      for (const absolute of batch) {
        const diagnostic = failed.get(absolute);
        if (diagnostic) {
          const message = isOxlintParserDiagnostic(diagnostic)
            ? `Could not parse source: ${diagnostic.message}`
            : `Oxlint scanner failed: ${diagnostic.message}`;
          errors.push({ stage: "server-architecture", field: path.relative(root, absolute), message });
          continue;
        }
        if (!Object.hasOwn(metadata, absolute)) {
          errors.push({ stage: "server-architecture", field: path.relative(root, absolute), message: "Oxlint did not confirm AST coverage." });
          continue;
        }
        const scanned = metadata[absolute];
        if (!scanned) throw new Error("Oxlint returned invalid server effect metadata.");
        for (const file of filesByPath.get(absolute) ?? []) results.set(file, scanned);
      }
    } catch (failure) {
      errors.push({ stage: "server-architecture", field: "oxlint", message: `Oxlint scanner failed: ${failure instanceof Error ? failure.message : String(failure)}` });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
  return { results, errors };
}

function isOxlintParserDiagnostic(diagnostic: OxlintDiagnostic | undefined): boolean {
  return diagnostic !== undefined && !diagnostic.code && Boolean(diagnostic.labels?.some(({ span }) =>
    Number.isInteger(span?.line) && Number.isInteger(span?.column)) &&
    !diagnostic.message.startsWith("Error running JS plugin."));
}
