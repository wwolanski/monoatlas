import path from "node:path";

import ts from "typescript";

import type { Project } from "#src/features/repository/application/ports/in/types/module-resolution-settings-port.js";
import type { SemanticDeclaration, SemanticPortObservation, SemanticPortTypes, SemanticTypeFact } from "#src/features/repository/application/ports/in/types/semantic-port-observation-port.js";
import { createResolverContext } from "#src/features/repository/application/resolver-context.js";
import type { AnalysisCache } from "#src/features/repository/infrastructure/observation/analysis-cache.types.js";
import { isZodTypeComputation } from "#src/features/repository/infrastructure/observation/port-adapter/zod-type-computation.js";
import { currentSemanticProbes, semanticDigest, semanticInputs } from "#src/features/repository/infrastructure/observation/semantic-inputs.js";
import type { SemanticProbes } from "#src/features/repository/infrastructure/observation/semantic-inputs.types.js";
import type { typeScriptProjectMembership } from "#src/features/repository/infrastructure/observation/typescript-project-membership.js";

type CompilerProject = Pick<Project, "path" | "fileNames"> & { options?: object; references?: readonly string[] };
type ComputingNode = ts.TypeReferenceNode | ts.ImportTypeNode;
interface ProjectFacts { files: SemanticPortTypes["files"]; probes: SemanticProbes }

const containers = new Set(["Array", "ReadonlyArray", "Map", "ReadonlyMap", "Set", "ReadonlySet", "Promise", "Iterable", "AsyncIterable"]);
const libraryData = new Set(["Date", "Uint8Array", "Error", "AbortSignal"]);
const uncertain = (reason: string): SemanticTypeFact => ({ reason });

function computingNodes(file: ts.SourceFile): ComputingNode[] {
  const result: ComputingNode[] = [];
  const module = { file: file.fileName, sourceFile: file, contents: file.text };
  const visit = (node: ts.Node) => {
    if (isZodTypeComputation(module, node)) result.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return result;
}

function declarationFacts(type: ts.Type, digest: (file: ts.SourceFile) => string): SemanticDeclaration[] {
  const declarations = new Set([...(type.aliasSymbol?.declarations ?? []), ...(type.getSymbol()?.declarations ?? [])]);
  return [...declarations].flatMap((declaration) => {
    if (!ts.isInterfaceDeclaration(declaration) && !ts.isTypeAliasDeclaration(declaration) && !ts.isClassDeclaration(declaration)) return [];
    if (!declaration.name) return [];
    const file = declaration.getSourceFile();
    return [{ file: path.resolve(file.fileName), name: declaration.name.text, start: declaration.getStart(file), sourceDigest: digest(file) }];
  });
}

function typeFacts(program: ts.Program, type: ts.Type, location: ts.Node, digest: (file: ts.SourceFile) => string): SemanticTypeFact {
  const checker = program.getTypeChecker();
  const known = new Map<ts.Type, number>();
  let budget = 10000;
  function visit(current: ts.Type): SemanticTypeFact {
    if (--budget < 0) return uncertain("semantic-type-complexity-limit");
    if (current.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter | ts.TypeFlags.Conditional |
      ts.TypeFlags.IndexedAccess | ts.TypeFlags.Substitution | ts.TypeFlags.NonPrimitive)) return uncertain("unresolved-semantic-type");
    if (!(current.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection | ts.TypeFlags.Union))) return {};
    const previous = known.get(current);
    if (previous !== undefined) return { reference: previous };
    const id = known.size;
    known.set(current, id);
    return { id, ...describe(current) };
  }
  function describe(current: ts.Type): SemanticTypeFact {
    if (current.isUnion()) return { declarations: declarationFacts(current, digest), parts: current.types.map(visit) };
    const symbol = current.getSymbol();
    const name = symbol?.getName() ?? "";
    const library = symbol?.declarations?.some((declaration) => program.isSourceFileDefaultLibrary(declaration.getSourceFile()));
    if (checker.isTupleType(current)) {
      const parts = checker.getTypeArguments(current as ts.TypeReference).map(visit);
      const members = Object.fromEntries(checker.getPropertiesOfType(current).filter((property) => /^(0|[1-9]\d*)$/.test(property.getName()))
        .map((property) => [property.getName(), visit(checker.getTypeOfSymbolAtLocation(property, location))]));
      return { container: "tuple", parts, members };
    }
    if (checker.isArrayType(current) || library && containers.has(name)) {
      return { container: name || "Array", parts: checker.getTypeArguments(current as ts.TypeReference).map(visit) };
    }
    if (library && libraryData.has(name)) return {};
    const declarations = declarationFacts(current, digest);
    const callable = current.getCallSignatures().length > 0 || current.getConstructSignatures().length > 0;
    // Named callable results carry the checker declaration. Their signatures
    // belong to the port itself and are inspected by the ordinary collector.
    if (callable && !current.isIntersection()) return { declarations, callable };
    const members = Object.fromEntries(checker.getPropertiesOfType(current).map((property) =>
      [property.getName(), visit(checker.getTypeOfSymbolAtLocation(property, location))]));
    return { declarations, members, ...(current.isIntersection() ? { intersection: true, parts: current.types.map(visit) } : {}), index: checker.getIndexInfosOfType(current).map(({ keyType, type: value }) => ({
      key: keyType.flags & ts.TypeFlags.String ? "string" : keyType.flags & ts.TypeFlags.Number ? "number" : "unsupported",
      type: visit(value),
    })) };
  }
  return visit(type);
}

function semanticProgram(root: string, project: CompilerProject, system: typeof ts.sys) {
  const configPath = path.resolve(root, project.path);
  const read = ts.readConfigFile(configPath, system.readFile.bind(system));
  if (read.error) return null;
  const parsed = ts.parseJsonConfigFileContent(read.config, system, path.dirname(configPath), undefined, configPath);
  if (parsed.errors.length || parsed.options.noCheck || !project.fileNames ||
    project.options && JSON.stringify(parsed.options) !== JSON.stringify(project.options) ||
    project.references && JSON.stringify((parsed.projectReferences ?? []).map(ts.resolveProjectReferencePath)) !== JSON.stringify(project.references) ||
    JSON.stringify([...parsed.fileNames].sort()) !== JSON.stringify([...project.fileNames].sort())) return null;
  const host = ts.createCompilerHost(parsed.options, true);
  host.readFile = system.readFile.bind(system);
  host.fileExists = system.fileExists.bind(system);
  host.directoryExists = system.directoryExists.bind(system);
  host.getDirectories = system.getDirectories.bind(system);
  host.realpath = system.realpath?.bind(system);
  host.readDirectory = system.readDirectory.bind(system);
  host.getCurrentDirectory = () => root;
  return ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, projectReferences: parsed.projectReferences, host });
}

/** Build only projects containing supported computing type expressions. The
 * returned snapshot contains plain facts, so no compiler program survives the
 * observation or crosses a worker boundary. */
export function observeSemanticPortTypesWith(useMembership: typeof typeScriptProjectMembership, root: string, projects: readonly CompilerProject[],
  cache?: Pick<AnalysisCache, "get" | "put" | "installation"> | null): SemanticPortObservation {
  const inputs = semanticInputs();
  const membership = useMembership(projects, createResolverContext());
  const files: SemanticPortTypes["files"] = {};
  const candidates = new Map<CompilerProject, string[]>();
  for (const filename of new Set(projects.flatMap((project) => project.fileNames ?? []))) {
    // All project roots are already part of workspace freshness. Avoid parsing
    // unrelated source in this additional, optional semantic observation.
    const source = ts.sys.readFile(filename);
    if (!source || !source.includes("zod") || !/\b(?:infer|output)\b/.test(source)) continue;
    const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
    const nodes = computingNodes(file);
    if (!nodes.length) continue;
    const owners = membership.projectsForFile(filename);
    const types = Object.fromEntries(nodes.map((node) => [String(node.getStart(file)), uncertain(
      owners.length === 1 ? "unavailable-semantic-project" : "ambiguous-semantic-project")]));
    files[filename] = { sourceDigest: semanticDigest(source), types };
    if (owners.length !== 1) continue;
    const selected = candidates.get(owners[0]) ?? [];
    selected.push(filename);
    candidates.set(owners[0], selected);
  }
  for (const [project, selected] of candidates) {
    // Keep compiler observations local to a project. A change elsewhere in
    // the workspace need not invalidate these types. Recheck all compiler
    // probes both on lookup and at the final freshness checkpoint.
    const key = cache && semanticDigest(JSON.stringify([root, ts.version, ts.sys.getExecutingFilePath(),
      cache.installation, project, selected.map((file) => [file, files[file].sourceDigest])]));
    const stored = key && cache?.get<ProjectFacts>("semantic-project", key);
    if (stored && currentSemanticProbes(stored.probes)) {
      inputs.merge(stored.probes);
      Object.assign(files, stored.files);
      continue;
    }
    const local = semanticInputs();
    try {
      const program = semanticProgram(root, project, local.system);
      if (!program) continue;
      const diagnostics = ts.getPreEmitDiagnostics(program);
      const unreliable = diagnostics.some(({ category }) => category === ts.DiagnosticCategory.Error);
      const digests = new Map<ts.SourceFile, string>();
      const digest = (file: ts.SourceFile) => {
        if (!digests.has(file)) digests.set(file, semanticDigest(file.text));
        return digests.get(file)!;
      };
      for (const filename of selected) {
        const file = program.getSourceFile(filename);
        const snapshot = files[filename];
        if (!file || digest(file) !== snapshot.sourceDigest) {
          const reason = file ? "semantic-source-mismatch" : "semantic-file-not-in-program";
          for (const key of Object.keys(snapshot.types)) snapshot.types[key] = uncertain(reason);
          continue;
        }
        for (const node of computingNodes(file)) {
          snapshot.types[String(node.getStart(file))] = unreliable
            ? uncertain("unreliable-semantic-project")
            : typeFacts(program, program.getTypeChecker().getTypeFromTypeNode(node), node, digest);
        }
      }
      if (key && local.stable()) cache?.put("semantic-project", key, {
        files: Object.fromEntries(selected.map((file) => [file, files[file]])), probes: local.observations,
      });
    } catch {
      // The initial unknown facts remain when the compiler cannot establish
      // a program. No fallback guesses the result from the schema's spelling.
    } finally { inputs.merge(local.observations, local.stable()); }
  }
  const fingerprint = inputs.fingerprint();
  return { types: { files, fingerprint }, fingerprint, paths: [...inputs.paths], current: inputs.current };
}
