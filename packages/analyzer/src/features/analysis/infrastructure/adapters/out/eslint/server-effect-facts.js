import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { oxlintFilePattern, oxlintInputBatches } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-input-batches.js";
import {
  coreIoVisitors,
  processEnvironmentVisitors,
} from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/core-io-visitors.js";
import { createImportOrigins } from "#src/features/repository/infrastructure/adapters/out/import-origins.js";
import { moduleDependencyVisitors } from "#src/features/repository/infrastructure/adapters/out/module-dependency-visitors.js";
import { staticModuleSpecifier } from "#src/features/repository/infrastructure/adapters/out/module-specifier-resolver.js";

const slash = (value) => value.replaceAll(path.sep, "/");
const require = createRequire(import.meta.url);
const oxlintAdapter = new URL("./server-effect-oxlint-plugin.js", import.meta.url);
const packageRoot = (specifier) => {
  if (specifier.startsWith("node:")) return specifier.split("/")[0];
  const parts = specifier.split("/");
  return parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
};

export const serverEffectsRule = (effects, unknown, filename, root, settings) => ({
  meta: { schema: [] },
  create(context) {
    let currentNode = null;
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
      const names = parent.specifiers?.length ? parent.specifiers.map((item) =>
        item.type === "ImportDefaultSpecifier" ? "default"
          : item.type === "ImportNamespaceSpecifier" ? "*"
            : item.imported?.name ?? item.imported?.value ?? item.local?.name ?? "*") : ["*"];
      const origins = names.flatMap((name) => resolve(filename, specifier, name));
      // Origins are symbol-aware: adding the raw local specifier here would
      // incorrectly attribute every re-export in a barrel to each importer.
      const isReExport = parent.type === "ExportNamedDeclaration" || parent.type === "ExportAllDeclaration";
      const facts = new Map();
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
        effects.push({ node: source, fact });
      }
    }, context);
    const listeners = [
      coreIoVisitors(context,
        (node, fact) => effects.push({ node, fact }),
        (node, reason) => unknown.push({ node, reason })),
      processEnvironmentVisitors(context,
        (node, fact) => effects.push({ node, fact })),
      dependencyVisitors,
      {
        ImportExpression(node) {
        if (staticModuleSpecifier(node.source) === null) {
          unknown.push({ node, reason: "The dynamic import address is not a static string." });
        }
        },
      },
    ];
    const merged = {};
    for (const visitor of listeners) for (const [event, handler] of Object.entries(visitor)) {
      const previous = merged[event];
      merged[event] = previous ? (node) => { previous(node); handler(node); } : handler;
    }
    return merged;
  },
});

/** Collect bounded syntax-only Node I/O and process environment facts from repository files. */
export function collectServerEffectFacts({ root, files, settings = {} } = {}) {
  const effects = [];
  const unknown = [];
  const errors = [];
  if (typeof root !== "string" || !Array.isArray(files)) {
    return { effects, unknown, errors: [{ stage: "server-architecture", field: "path", message: "A repository root and file path array are required." }] };
  }

  const pending = [];
  for (const file of files) {
    if (typeof file !== "string" || file.trim() === "") {
      errors.push({ stage: "server-architecture", field: "path", message: "A non-empty repository-relative file path is required." });
      continue;
    }
    try {
      fs.accessSync(path.resolve(root, file), fs.constants.R_OK);
    } catch (error) {
      errors.push({ stage: "server-architecture", field: file, message: `Could not read source file: ${error.message}` });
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
      const row = { path: slash(file), line, column };
      if (Object.hasOwn(fact, "dependencySpecifier")) {
        if (fact.dependencyPackage) row.dependencyPackage = fact.dependencyPackage;
        row.dependencySpecifier = fact.dependencySpecifier;
        if (fact.dependencyPath) row.dependencyPath = slash(fact.dependencyPath);
        if (fact.dependencyForm) row.dependencyForm = fact.dependencyForm;
      } else {
        row.api = fact.api;
        row.kind = fact.kind;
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

export function runServerEffectsOxlint({ root, files, settings = {} }) {
  const results = new Map();
  const errors = [];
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
      if (command.error || command.signal || ![0, 1].includes(command.status)) {
        const reason = command.error?.message ?? command.stderr?.trim() ?? `Oxlint exited with status ${command.status ?? command.signal}.`;
        errors.push({ stage: "server-architecture", field: "oxlint", message: `Oxlint scanner failed: ${reason}` });
        continue;
      }

      let output;
      try {
        output = JSON.parse(command.stdout || "{}");
      } catch (error) {
        errors.push({ stage: "server-architecture", field: "oxlint", message: `Oxlint returned invalid JSON: ${error.message}` });
        continue;
      }
      if (!Array.isArray(output.diagnostics)) {
        errors.push({ stage: "server-architecture", field: "oxlint", message: "Oxlint returned no diagnostics array." });
        continue;
      }

      const expected = new Set(batch);
      const failed = new Map();
      for (const diagnostic of output.diagnostics) {
        const absolute = typeof diagnostic.filename === "string" && path.resolve(root, diagnostic.filename);
        if (!expected.has(absolute)) throw new Error("Oxlint returned a diagnostic outside the requested source scope.");
        if (diagnostic.severity === "error") failed.set(absolute, diagnostic);
      }
      const metadata = JSON.parse(fs.readFileSync(metadataFile, "utf8"));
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
        for (const file of filesByPath.get(absolute)) results.set(file, metadata[absolute]);
      }
    } catch (error) {
      errors.push({ stage: "server-architecture", field: "oxlint", message: `Oxlint scanner failed: ${error.message}` });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
  return { results, errors };
}

function isOxlintParserDiagnostic(diagnostic) {
  return !diagnostic?.code && diagnostic.labels?.some(({ span }) =>
    Number.isInteger(span?.line) && Number.isInteger(span?.column)) &&
    !diagnostic.message.startsWith("Error running JS plugin.");
}
