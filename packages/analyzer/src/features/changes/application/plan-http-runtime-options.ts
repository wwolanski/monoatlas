import { type FastifyRuntimeOptions, validateHttpRuntimeOptions } from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import type {
  FastifyProjection, PlanningServices, ServerDraft, ServerUpdate,
} from "#src/features/changes/application/planning-services.types.js";

type Manifest = Partial<Record<"dependencies" | "devDependencies" | "peerDependencies" | "optionalDependencies" | "scripts", Record<string, string>>> & { name?: string; version?: string; packageManager?: string; workspaces?: unknown };

function normalizedOptions(architecture: ServerDraft) {
  return architecture?.fastify?.options ?? null;
}

function architectureWithoutOptions(architecture: ServerDraft) {
  const result = structuredClone(architecture);
  if (result.fastify) Reflect.deleteProperty(result.fastify, "options");
  return result;
}

function architectureWithoutPublicationRoute(architecture: ServerDraft) {
  const route = architecture?.fastify?.options?.openapiPublication?.route;
  const result = architectureWithoutOptions(architecture);
  if (route && Array.isArray(result.fastify!.routes)) {
    result.fastify!.routes = result.fastify!.routes.filter((entry) =>
      !(entry.kind === "technical" && entry.method === "GET" && entry.url === route));
  }
  return result;
}

function hasPublicationRoute(architecture: ServerDraft) {
  const route = architecture?.fastify?.options?.openapiPublication?.route;
  if (!route) return true;
  return Array.isArray(architecture.fastify!.routes) && architecture.fastify!.routes.some((entry) =>
    entry.kind === "technical" && entry.method === "GET" && entry.url === route);
}

function managedBlock(projection: FastifyProjection) {
  return [...projection.setup, ...projection.registrations].join("\n");
}

function importBindings(importLine: string) {
  const match = importLine.match(/^import ([A-Za-z_$][\w$]*) from ["']([^"']+)["'];?$/);
  return match ? { local: match[1], packageName: match[2] } : null;
}

function validManifest(manifest: unknown): manifest is Manifest {
  const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
  return isRecord(manifest) && ["dependencies", "devDependencies", "peerDependencies"].every((field) =>
    manifest[field] === undefined || isRecord(manifest[field]));
}

function replaceManagedSource(source: string, adapter: PlanningServices, before: FastifyRuntimeOptions | null, after: FastifyRuntimeOptions | null) {
  const managedRange = /^[ \t]*\/\/ monoatlas:managed-http-options:v1[ \t]*\r?\n([\s\S]*?)^[ \t]*\/\/ monoatlas:managed-http-options:v1:end[ \t]*$/m;
  const match = managedRange.exec(source);
  if (!match) return null;
  const environmentExpression = source.includes("const environment = options.environment ?? process.env;")
    ? "environment"
    : source.includes("environment?: NodeJS.ProcessEnv;") ? "(options.environment ?? process.env)" : "process.env";
  const beforeProjection = adapter.projectFastifyOptions(before, { environmentExpression });
  const afterProjection = adapter.projectFastifyOptions(after, { environmentExpression });
  if (match[1].trim() !== managedBlock(beforeProjection).trim()) return null;

  const beforeImports = beforeProjection.imports;
  for (const importLine of beforeImports) {
    if (source.split(importLine).length !== 2) return null;
    const binding = importBindings(importLine);
    if (!binding) return null;
    const expectedUses = (managedBlock(beforeProjection).match(new RegExp(`\\b${binding.local}\\b`, "g")) ?? []).length + 1;
    const actualUses = (source.match(new RegExp(`\\b${binding.local}\\b`, "g")) ?? []).length;
    if (actualUses !== expectedUses) return null;
  }

  const beforePackages = new Set(beforeImports.map((line) => importBindings(line)?.packageName));
  for (const packageName of beforePackages) {
    if (source.split(`from "${packageName}"`).length > 2 || source.split(`from '${packageName}'`).length > 2) return null;
  }
  for (const importLine of afterProjection.imports) {
    if (beforeImports.includes(importLine)) continue;
    const binding = importBindings(importLine);
    if (!binding || new RegExp(`\\b${binding.local}\\b`).test(source) ||
        source.includes(`from "${binding.packageName}"`) || source.includes(`from '${binding.packageName}'`)) return null;
  }

  let updated = source;
  for (const importLine of beforeImports) {
    const escaped = importLine.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
    updated = updated.replace(new RegExp(`^[ \\t]*${escaped}[ \\t]*\\r?\\n?`, "m"), "");
  }
  const importLines = [...updated.matchAll(/^import .*;?[ \t]*$/gm)];
  if (!importLines.length && afterProjection.imports.length) return null;
  if (afterProjection.imports.length) {
    const lastImport = importLines.at(-1)!;
    const importEnd = lastImport.index + lastImport[0].length;
    updated = `${updated.slice(0, importEnd)}\n${afterProjection.imports.join("\n")}${updated.slice(importEnd)}`;
  }

  const currentMatch = managedRange.exec(updated);
  if (!currentMatch) return null;
  const blockStart = currentMatch.index + currentMatch[0].indexOf(currentMatch[1]);
  const blockEnd = blockStart + currentMatch[1].length;
  const replacement = managedBlock(afterProjection);
  return { contents: `${updated.slice(0, blockStart)}${replacement ? `\n${replacement}\n` : "\n"}${updated.slice(blockEnd)}`,
    projection: afterProjection };
}

function updatedManifest(context: PlanContext, manifestPath: string, projection: FastifyProjection) {
  if (context.observe(manifestPath).kind !== "file") return null;
  let manifest: unknown;
  try { manifest = JSON.parse(context.read(manifestPath)); }
  catch { return null; }
  if (!validManifest(manifest)) return null;

  const dependencies = { ...(manifest.dependencies ?? {}) };
  for (const [packageName, version] of Object.entries(projection.dependencies)) {
    if (dependencies[packageName] && dependencies[packageName] !== version) return null;
    if (manifest.devDependencies?.[packageName] || manifest.peerDependencies?.[packageName]) return null;
    dependencies[packageName] = version;
  }
  return { contents: `${JSON.stringify({ ...manifest, ...(Object.keys(dependencies).length ? { dependencies } : {}) }, null, 2)}\n` };
}

function replaceManagedTestFixtures(source: string, beforeOptions: FastifyRuntimeOptions | null, afterOptions: FastifyRuntimeOptions | null, adapter: PlanningServices) {
  const before = adapter.projectFastifyOptions(beforeOptions).testFixtures;
  const after = adapter.projectFastifyOptions(afterOptions).testFixtures;
  if (!before || !after) return null;
  if (canonicalJson(before) === canonicalJson(after)) return { contents: source, changed: false };

  const rateLimitRange = /^[ \t]*\/\/ monoatlas:managed-rate-limit-test:v1[ \t]*\r?\n([\s\S]*?)^[ \t]*\/\/ monoatlas:managed-rate-limit-test:v1:end[ \t]*$/m;
  const rateLimitMatch = rateLimitRange.exec(source);
  if (!rateLimitMatch || (source.match(/^[ \t]*\/\/ monoatlas:managed-rate-limit-test:v1[ \t]*$/gm) ?? []).length !== 1 ||
      (source.match(/^[ \t]*\/\/ monoatlas:managed-rate-limit-test:v1:end[ \t]*$/gm) ?? []).length !== 1 ||
      rateLimitMatch[1].trim() !== before.rateLimit.trim()) return null;
  const oldEnvironmentLine = `const environment = Object.fromEntries(${JSON.stringify(Object.entries(before.environment))});`;
  const newEnvironmentLine = `const environment = Object.fromEntries(${JSON.stringify(Object.entries(after.environment))});`;
  const oldEnvironmentBlock = `// monoatlas:managed-http-test-environment:v1\n${oldEnvironmentLine}`;
  if (source.split(oldEnvironmentBlock).length !== 2 ||
      (source.match(/^\/\/ monoatlas:managed-http-test-environment:v1[ \t]*$/gm) ?? []).length !== 1) return null;

  let updated = source.replace(oldEnvironmentBlock,
    `// monoatlas:managed-http-test-environment:v1\n${newEnvironmentLine}`);
  const updatedMatch = rateLimitRange.exec(updated);
  if (!updatedMatch) return null;
  const blockStart = updatedMatch.index + updatedMatch[0].indexOf(updatedMatch[1]);
  const blockEnd = blockStart + updatedMatch[1].length;
  const replacement = after.rateLimit;
  updated = `${updated.slice(0, blockStart)}${replacement ? `\n${replacement}\n` : "\n"}${updated.slice(blockEnd)}`;
  return { contents: updated, changed: true };
}

/** Plan a bounded set of HTTP option changes when the generated managed block is present. */
export function planHttpRuntimeOptions(context: PlanContext, { applicationId, workspace, previousArchitecture, nextArchitecture }: ServerUpdate): { changed: boolean; handled: boolean; } {
  const before = normalizedOptions(previousArchitecture);
  const after = normalizedOptions(nextArchitecture);
  if (canonicalJson(before) === canonicalJson(after)) return { changed: false, handled: true };
  if (!previousArchitecture?.fastify || !nextArchitecture?.fastify) return { changed: false, handled: false };

  const issues = validateHttpRuntimeOptions(after);
  if (issues.length) {
    context.block("invalid-http-runtime-options", ".monoatlas/config.yaml", issues.map(({ message }) => message).join(" "));
    return { changed: true, handled: true };
  }

  const onlyRuntimeOptionsChanged = canonicalJson(architectureWithoutPublicationRoute(previousArchitecture)) ===
    canonicalJson(architectureWithoutPublicationRoute(nextArchitecture));
  const openApiExportChanged = canonicalJson(before?.openapiExport ?? null) !== canonicalJson(after?.openapiExport ?? null);
  let managed = onlyRuntimeOptionsChanged && !openApiExportChanged && hasPublicationRoute(nextArchitecture);
  const entryFile = workspace && nextArchitecture.fastify.entry?.file
    ? context.adapter.path.posix.join(workspace.root, nextArchitecture.fastify.entry.file)
    : null;
  const manifestPath = workspace?.manifest ?? (workspace ? context.adapter.path.posix.join(workspace.root, "package.json") : null);
  const beforeFixtures = context.adapter.projectFastifyOptions(before).testFixtures;
  const afterFixtures = context.adapter.projectFastifyOptions(after).testFixtures;
  const testFixturesChanged = canonicalJson(beforeFixtures) !== canonicalJson(afterFixtures);
  const testFile = workspace && nextArchitecture.directories?.tests
    ? context.adapter.path.posix.join(workspace.root, nextArchitecture.directories.tests, "integration/server-runtime.integration.test.ts")
    : null;

  if (managed) {
    if (!entryFile || !manifestPath || context.observe(entryFile).kind !== "file") {
      managed = false;
    } else {
      const source = context.read(entryFile);
      const sourceAfter = replaceManagedSource(source, context.adapter, before, after);
      const manifestAfter = sourceAfter && updatedManifest(context, manifestPath, sourceAfter.projection);
      let testAfter = null;
      if (sourceAfter && manifestAfter && testFixturesChanged && testFile && context.observe(testFile).kind === "file") {
        testAfter = replaceManagedTestFixtures(context.read(testFile), before, after, context.adapter);
      }
      managed = sourceAfter !== null && manifestAfter !== null &&
        (!testFixturesChanged || (testAfter !== null && testAfter.changed));
      if (managed) {
        context.update(entryFile, sourceAfter!.contents, "http-runtime-option-registration");
        context.update(manifestPath, manifestAfter!.contents, "http-runtime-option-dependencies");
        if (testAfter?.changed) context.update(testFile!, testAfter.contents, "http-runtime-option-test-fixtures");
      }
    }
  }

  if (managed) {
    context.task("verify-http-runtime-options", workspace?.root ?? ".monoatlas/config.yaml",
      `Run server runtime checks for application "${applicationId}" and verify the configured HTTP option behavior.`);
    if (Object.keys(context.adapter.projectFastifyOptions(before).dependencies).some((packageName) =>
      !Object.hasOwn(context.adapter.projectFastifyOptions(after).dependencies, packageName))) {
      context.task("review-http-runtime-dependency", workspace?.manifest ?? workspace?.root,
        "Review whether removed HTTP plugins have any remaining uses before removing their dependencies from the application manifest.");
    }
  } else {
    context.task("configure-http-runtime-options", workspace?.root ?? ".monoatlas/config.yaml",
      `Apply HTTP runtime option changes for application "${applicationId}". Review ${entryFile ?? "the configured Fastify entry"} and ${manifestPath ?? "the application package manifest"}; generated OpenAPI artifacts may also require updates.`);
  }

  return { changed: true, handled: onlyRuntimeOptionsChanged };
}
