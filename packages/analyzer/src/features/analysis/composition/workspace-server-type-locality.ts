import path from "node:path";

import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { Server, ServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import { recordServerExecution } from "#src/features/analysis/composition/workspace-server-execution.js";
import { TYPE_LOCALITY_EXECUTOR, TYPE_LOCALITY_RULE_IDS, runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { serverPortBoundaryContexts } from "#src/features/architecture/index.js";
import type { selectServerSourceFiles } from "#src/features/repository/observations.js";
import { serverPortAdapterReferences } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";

const inside = (parent: string | null | undefined, child: string | null | undefined) => child === parent || (parent === "."
  ? typeof child === "string" && child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
  : typeof child === "string" && child.startsWith(`${parent}/`));
const joinWorkspacePath = (parent: string, child: string) => parent === "." ? child : `${parent}/${child}`;
interface ServerTypeLocalityContext {
  repositoryRoot: string; config: ProviderContext["config"]; app: Server; owner: Owner;
  ownerFiles: ReturnType<typeof selectServerSourceFiles>["ownerFiles"]; testFiles: ReturnType<typeof selectServerSourceFiles>["testFiles"];
  projects: ProviderContext["projects"]; command: ProviderContext["command"]; eslintArgs: string[];
  diagnostics: ServerAnalysis["diagnostics"]; errors: ServerAnalysis["errors"]; execution: ServerAnalysis["execution"];
}

export function runServerTypeLocality({ repositoryRoot, config, app, owner, ownerFiles, testFiles, projects, command, eslintArgs, diagnostics, errors, execution }: ServerTypeLocalityContext): void {
  const model = config?.model ?? config;
  const tooling = config?.tooling ?? model?.tooling ?? {};
  const typeSelected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const typeFiles = ownerFiles.filter((file) => !testFiles.has(file.path) &&
    [".cts", ".mts", ".ts", ".tsx"].includes(path.extname(file.path).toLowerCase())).map((file) => file.path);
  const typeFileSet = new Set(typeFiles.map((file) => path.resolve(repositoryRoot, file)));
  const appProjects = projects.filter((project) => {
    const projectRoot = path.resolve(repositoryRoot, project.path);
    return (project.owner?.applicationId === app.id || project.workspaceId === app.workspaceId) &&
      inside(app.root, project.path) && inside(path.resolve(repositoryRoot, app.root), projectRoot);
  });
  const eligibleTypeFiles = [...new Set(appProjects.flatMap((project) => project.fileNames ?? project.files ?? [])
    .map((file) => path.resolve(repositoryRoot, file)).filter((file) => typeFileSet.has(file)))];
  const eligibleTypeFileSet = new Set(eligibleTypeFiles);
  const typeRules = { ...tooling.rules, ...app.rules };
  const typeConfig = { ...tooling, ...config, typeLocality: tooling.typeLocality ?? config?.typeLocality, rules: typeRules };
  const enabledTypeRules = TYPE_LOCALITY_RULE_IDS.filter((ruleId) => getRuleControl(typeRules, ruleId).enabled);
  let typeResult;
  let typeError;
  if (typeSelected && enabledTypeRules.length && typeFiles.length && eligibleTypeFiles.length) {
    try {
      const sourceRoot = app.paths?.source ?? joinWorkspacePath(app.root, app.architecture?.directories?.source ?? "src");
      const publicEntry = app.architecture?.entries?.public;
      const publicApiFiles = !publicEntry ? [] : [...new Set((app.units ?? [])
        .map((unit) => path.resolve(repositoryRoot, unit.path, publicEntry))
        .filter((file) => {
          const relativeFile = path.relative(repositoryRoot, file).split(path.sep).join("/");
          return typeFileSet.has(file) && eligibleTypeFileSet.has(file) && inside(app.root, relativeFile);
        }))];
      typeResult = runWorkspaceTypeLocality({ root: repositoryRoot, repositoryRoot, config: typeConfig,
        projects: appProjects, eligibleFiles: eligibleTypeFiles, requiredFiles: typeFiles, sourceRoots: [sourceRoot],
        publicApiFiles, portReferences: serverPortAdapterReferences(serverPortBoundaryContexts(app)), evidence: {} });
      diagnostics.push(...typeResult.diagnostics);
    } catch (error) {
      typeError = error instanceof Error ? error.message : String(error);
    }
}
for (const ruleId of TYPE_LOCALITY_RULE_IDS) {
  const control = getRuleControl(typeRules, ruleId);
  const typePaths = typeFiles;
  const description = `Type-locality for server application ${app.id}.`;
  if (!typeSelected) execution.push(recordServerExecution({ ruleId, owner, status: "not-selected", paths: typePaths, description: `Type-locality was not selected for command "${command}".`, executor: TYPE_LOCALITY_EXECUTOR }));
  else if (!control.enabled) execution.push(recordServerExecution({ ruleId, owner, status: "disabled", paths: typePaths, description: `Rule ${ruleId} is disabled for application ${app.id}.`, executor: TYPE_LOCALITY_EXECUTOR }));
  else if (!typeFiles.length) execution.push(recordServerExecution({ ruleId, owner, status: "not-applicable", paths: [], description: "No server-owned TypeScript source files are in scope.", executor: TYPE_LOCALITY_EXECUTOR }));
  else if (!eligibleTypeFiles.length) {
    const message = `Server application ${app.id} has TypeScript source files but no explicit owned TypeScript project; type-locality coverage is unknown.`;
    errors.push({ stage: "type-locality", message, owner: structuredClone(owner) });
    execution.push(recordServerExecution({ ruleId, owner, status: "failed", paths: typePaths, description, error: message, executor: TYPE_LOCALITY_EXECUTOR }));
  } else if (typeError) {
    errors.push({ stage: "type-locality", message: typeError, owner: structuredClone(owner) });
    execution.push(recordServerExecution({ ruleId, owner, status: "failed", paths: typePaths, description, error: typeError, executor: TYPE_LOCALITY_EXECUTOR }));
  } else execution.push(recordServerExecution({ ruleId, owner, status: "completed", paths: typeResult?.evidence[ruleId]?.paths ?? [], description, executor: TYPE_LOCALITY_EXECUTOR }));
}
}
