import fs from "node:fs";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";

import {
  coreIoVisitors,
  processEnvironmentVisitors,
} from "#src/infrastructure/eslint/rules/architecture/core-io-visitors.js";
import { createImportOrigins } from "#src/infrastructure/repository/import-origins.js";
import { moduleDependencyVisitors } from "#src/infrastructure/repository/module-dependency-visitors.js";
import { staticModuleSpecifier } from "#src/infrastructure/repository/module-specifier-resolver.js";

const slash = (value) => value.replaceAll(path.sep, "/");
const packageRoot = (specifier) => {
  if (specifier.startsWith("node:")) return specifier.split("/")[0];
  const parts = specifier.split("/");
  return parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
};

const serverEffectsRule = (effects, unknown, filename, root, settings) => ({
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

  const linter = new Linter();
  for (const file of files) {
    if (typeof file !== "string" || file.trim() === "") {
      errors.push({ stage: "server-architecture", field: "path", message: "A non-empty repository-relative file path is required." });
      continue;
    }
    let source;
    try {
      source = fs.readFileSync(path.resolve(root, file), "utf8");
    } catch (error) {
      errors.push({ stage: "server-architecture", field: file, message: `Could not read source file: ${error.message}` });
      continue;
    }

    const fileEffects = [];
    const fileUnknown = [];
    const config = [{
      files: ["**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}"],
      languageOptions: { ecmaVersion: "latest", sourceType: "module", parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { repoatlas: { rules: { "server-effects": serverEffectsRule(fileEffects, fileUnknown, file, root, settings) } } },
      rules: { "repoatlas/server-effects": "error" },
    }];
    const messages = linter.verify(source, config, {
      filename: file,
    });
    for (const message of messages) {
      if (!message.fatal && message.ruleId) continue;
      errors.push({
        stage: "server-architecture",
        field: file,
        message: `Could not parse source: ${message.message}`,
      });
    }
    for (const { node, fact } of fileEffects) {
      const row = {
        path: slash(file),
        line: node.loc.start.line,
        column: node.loc.start.column + 1,
      };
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
    for (const { node, reason } of fileUnknown) {
      unknown.push({ path: slash(file), ...(node?.loc?.start ? { line: node.loc.start.line } : {}), reason });
    }
  }
  return { effects, unknown, errors };
}
