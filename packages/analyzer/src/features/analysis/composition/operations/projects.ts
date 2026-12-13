import path from "node:path";

import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { declaredTypeScriptProjects } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.js";
import type { CompilerConfig } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.types.js";
import { buildWorkspaceProjectGraph } from "#src/features/analysis/infrastructure/typescript/workspace-projects.js";
import type { Inventory, ProjectFailure } from "#src/features/analysis/infrastructure/typescript/workspace-projects.types.js";


import type typescript from "typescript";

interface ProjectDiscovery {
  projects: { path: string; options: typescript.CompilerOptions; fileNames: string[]; references: string[]; owner: Owner; workspaceId: string }[];
  errors: ProjectFailure[];
  observedPaths?: string[];
}

/** Discover explicit TypeScript projects and their references without compiling or emitting files. */
export function discoverWorkspaceProjects({ root, config, inventory }: { root?: string; config?: CompilerConfig; inventory: Inventory }): ProjectDiscovery {
  const absoluteRoot = path.resolve(root ?? process.cwd());
  const tooling = config?.tooling ?? config ?? {};
  const configured = declaredTypeScriptProjects(tooling);
  if (!Array.isArray(configured) || configured.some((entry) => typeof entry !== "string" || entry.length === 0)) {
    return { projects: [], errors: [{ stage: "typecheck", kind: "configuration", message: "TypeScript projects must be explicit repository-relative paths." }] };
  }
  if (configured.some((entry) => path.isAbsolute(entry) || entry === ".." || entry.startsWith(`..${path.sep}`) || entry.startsWith("../"))) {
    return { projects: [], errors: [{ stage: "typecheck", kind: "scope", message: "TypeScript project paths must be repository-relative and must not escape the repository root." }] };
  }
  if (!configured.length) return { projects: [], errors: [] };
  try {
    const graph = buildWorkspaceProjectGraph(absoluteRoot, inventory, configured, { allowPartial: true });
    const projects = [...graph.projects.values()].map((project) => ({
      path: project.id,
      options: project.parsed.options,
      fileNames: [...project.files],
      references: project.references.map((reference) => path.resolve(absoluteRoot, reference)),
      owner: project.ownerNode.owner && typeof project.ownerNode.owner === "object" ? structuredClone(project.ownerNode.owner) : { kind: "repository" },
      workspaceId: project.ownerNode.workspaceId ?? project.ownerNode.id,
    }));
    return { projects, errors: graph.errors ?? [], observedPaths: graph.observedPaths };
  } catch (error) {
    return { projects: [], errors: [{ stage: "typecheck", kind: "project-graph", message: error instanceof Error ? error.message : String(error) }] };
  }
}
