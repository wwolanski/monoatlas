import fs from "node:fs";
import path from "node:path";

import type { ReferenceSettings } from "#src/features/analysis/application/ports/out/types/structure-checks-port.js";
import { auditTrackedArchitectureMarkers, auditUntouchedOptionalSeedTemplates } from "#src/features/analysis/infrastructure/checks/tracked-seed-artifacts.js";
import { seedRuntimeCatalog } from "#src/features/architecture/catalogs.js";
import {
  DEFAULT_PUBLIC_ENTRYPOINTS, architectureDecisionCatalog, createReferenceArchitecture, portableScopeNodes,
  extensionRequirements,
} from "#src/features/architecture/index.js";
import type { ArchitectureReferenceNode } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import { observeRepositorySelection, type RepositorySelection } from "#src/features/repository/selection.js";
import { getRuleControl } from "#src/features/rules/controls.js";

type ModelNode = Pick<ArchitectureReferenceNode, "path" | "kind" | "role" | "open"> & Partial<ArchitectureReferenceNode>;
interface Entry { absolute: string; kind: "file" | "directory" | "symlink" | "other" }
type Entries = Map<string, Entry>;
interface Finding { relative: string; ruleId: string; message: string; evidence: Record<string, unknown> }
interface Context {
  entries: Entries;
  ignores: readonly string[];
  root: string;
  source: string;
  observe: (relative: string) => void;
  report: (finding: Finding) => void;
  reportSymlink: (relative: string) => void;
  isEnabled: (ruleId: string, relative: string) => boolean;
}

interface PortableScopeInput {
  name: string;
  root: string;
  layers: Readonly<Record<string, string>>;
  portable?: { extensions: Readonly<Record<string, boolean>> } | null;
  reference: { nodes: readonly ModelNode[] } | null;
  publicEntry?: string;
}

/** Evaluate portable server/package structure nodes against their declared owner paths. */
export function checkPortableStructure({
  root = process.cwd(), scope, rules = {}, ignores = [], files = [], featureRoot, onEvidence, respectGitignore, selection: providedSelection,
  isUntouchedTemplate,
}: { root?: string; scope: PortableScopeInput; rules?: object; ignores?: readonly string[];
  files?: readonly { path: string; testOnly?: boolean }[]; featureRoot?: string;
  respectGitignore?: boolean;
  selection?: RepositorySelection;
  isUntouchedTemplate?: Parameters<typeof auditUntouchedOptionalSeedTemplates>[0]["isUntouchedTemplate"];
  onEvidence?: (evidence: { paths: string[]; coverage: "observed" | "unknown" }) => void }): ReturnType<typeof createDiagnostic>[] {
  const absoluteRoot = path.resolve(root);
  const diagnostics: ReturnType<typeof createDiagnostic>[] = [];
  const reported = new Set<string>();
  const enabled = (ruleId: string, relative: string) => isRuleEnabled(rules, ruleId, relative, { root: absoluteRoot });
  const report = ({ ruleId, relative, message, evidence }: Finding) => {
    const key = `${ruleId}\0${relative}`;
    if (reported.has(key) || ignored(relative, ignores) || !enabled(ruleId, relative)) return;
    reported.add(key);
    const control = getRuleControl(rules, ruleId);
    diagnostics.push(createDiagnostic({
      ruleId,
      capability: ruleId === "PLACEMENT-003" ? "repository.placement.assets" : "repository.structure.reference",
      provider: { id: "monoatlas", rule: "reference-structure", version: "2" },
      severity: control.severity ?? (["STRUCTURE-014", "DEAD-006"].includes(ruleId) ? "warning" : "error"),
      certainty: "deterministic",
      location: { file: relative },
      message,
      evidence,
      fix: { available: false, automatic: false },
    }));
  };
  const testPaths = new Set(files.filter((file) => file.testOnly).map((file) => file.path));
  const internalIgnores = [...ignores, "**/node_modules/**", "**/.git/**", "**/dist/**", "**/build/**", "**/coverage/**"];
  const reportSymlink = (relative: string) => report({ ruleId: "STRUCTURE-003", relative,
    message: `Inspected path "${relative}" is a symbolic link. Replace it with a real repository entry so the declared architecture stays inside the inspected workspace.`,
    evidence: { path: relative, kind: "symbolic-link" } });
  const selection = respectGitignore !== false ? providedSelection ?? observeRepositorySelection(absoluteRoot, { respectGitignore }) : undefined;
  const snapshot = scanScope({ root: absoluteRoot, scope: scope.root, ignores: internalIgnores, reportSymlink, selection });
  const visited = snapshot.entries;
  if (featureRoot && featureRoot !== scope.root) {
    const featureSnapshot = scanScope({ root: absoluteRoot, scope: featureRoot, ignores: internalIgnores, reportSymlink, selection });
    for (const [relative, current] of featureSnapshot.entries) visited.set(relative, current);
  }
  const symlinks = new Set([...visited].filter(([, current]) => current.kind === "symlink").map(([relative]) => relative));
  const observedPaths = new Set(visited.keys());
  const portableNodes = portableScopeNodes(scope);

  function auditPortableDeclarations() {
    if (selection?.status === "git") {
      const trackedPaths = new Set(selection.trackedPaths.map((tracked) => relativePath(absoluteRoot, path.resolve(absoluteRoot, tracked))));
      const closedDirectories = portableNodes.filter((node) => node.kind === "directory" && node.open === false).map(({ path }) => path);
      const declarations = portableNodes.filter((node) => node.kind === "directory" && node.open !== false &&
        (node.required || node.presence === "required" || node.presence === "optional"))
        .map(({ path, role, presence, required }) => ({ path, role, kind: "directory" as const, presence, required }));
      const findings = auditTrackedArchitectureMarkers({
        targetRoots: [scope.root], declaredPaths: declarations,
        entries: [...visited].map(([entryPath, entry]) => ({ path: entryPath, kind: entry.kind })), trackedPaths,
      });
      for (const finding of findings) {
        if (closedDirectories.some((closed) => finding.directory === closed || finding.directory.startsWith(`${closed}/`))) continue;
        report({ ruleId: "STRUCTURE-014", relative: finding.path,
          message: `Tracked architecture marker "${finding.path}" is redundant for declared ${finding.role ?? "directory"} path "${finding.directory}". Remove the marker after confirming the directory is preserved by its tracked contents or is optional.`,
          evidence: { path: finding.path, directory: finding.directory, role: finding.role, reason: finding.reason, tracked: true } });
      }
      const templateNodes = portableNodes.filter((node) => node.kind === "file" && node.contentKind === "starter" &&
        node.presence === "optional" && node.open !== false && (scope.root === "." || node.path === scope.root || node.path.startsWith(`${scope.root}/`)));
      const templateEntries = templateNodes.flatMap(({ path: file }) => {
        const current = visited.get(file);
        if (current?.kind !== "file" || !trackedPaths.has(file)) return [];
        try { return [{ path: file, kind: "file" as const, content: fs.readFileSync(current.absolute, "utf8") }]; }
        catch { return []; }
      });
      for (const finding of isUntouchedTemplate ? auditUntouchedOptionalSeedTemplates({ declaredPaths: templateNodes, entries: templateEntries, trackedPaths, isUntouchedTemplate }) : []) {
        report({ ruleId: "DEAD-006", relative: finding.path,
          message: `Optional ${finding.role} starter "${finding.path}" still matches versioned template "${finding.templateId}" exactly. Replace it with intended work or remove it after review; MonoAtlas does not delete files.`,
          evidence: { path: finding.path, role: finding.role, templateId: finding.templateId, templateVersion: finding.templateVersion, tracked: true, exactContent: true } });
      }
    }
  }
  auditPortableDeclarations();

  function checkPortableRequiredNodes() {
    for (const node of portableNodes) {
      if (!requiredNode(node) || ignored(node.path, ignores) || !(scope.root === "." || node.path === scope.root || node.path.startsWith(scope.root + "/"))) continue;
      if (!enabled("STRUCTURE-004", node.path) && !enabled("STRUCTURE-003", node.path)) continue;
      const parent = path.posix.dirname(node.path);
      if (node.path !== scope.root && (ignored(parent, ignores) || !hasRealDirectory(absoluteRoot, parent, visited))) continue;
      observedPaths.add(node.path);
      const current = visited.get(node.path) ?? inspectEntry(absoluteRoot, node.path);
      if (current?.kind === "symlink") continue; // STRUCTURE-003 already reports this path.
      if (current?.kind === node.kind) continue;
      report({ ruleId: "STRUCTURE-004", relative: node.path,
        message: current
          ? `Required architecture ${node.kind} "${node.path}" exists as a ${current.kind}. Replace it with the declared ${node.kind} so this responsibility occupies its configured path.`
          : `Required architecture ${node.kind} "${node.path}" is missing. Create the declared ${node.kind} under its existing owner.`,
        evidence: { path: node.path, expected: node.kind, ...(current ? { actual: current.kind } : {}), role: node.role, owner: scope.name } });
    }
  }
  checkPortableRequiredNodes();

  if (scope.publicEntry && visited.get(scope.root)?.kind === "directory" &&
      (visited.get(scope.publicEntry) ?? inspectEntry(absoluteRoot, scope.publicEntry))?.kind !== "file") {
    observedPaths.add(scope.publicEntry);
    report({ ruleId: "STRUCTURE-005", relative: scope.publicEntry,
      message: `Server module "${scope.name}" is missing its declared public entrypoint "${scope.publicEntry}". Create that file and export the module API there.`,
      evidence: { path: scope.publicEntry, expected: "file", owner: scope.name } });
  }

  const nodes = portableNodes;
  for (const node of nodes) {
    if (node.open !== false || node.kind !== "directory" || symlinks.has(node.path) || ignored(node.path, ignores)) continue;
    if (visited.get(node.path)?.kind !== "directory") continue;
    const expected = new Set(expectedChildren(node, new Map(nodes.map((child) => [child.path, child]))).map((child) => path.posix.basename(child.path)));
    for (const child of directChildren(visited, node.path)) {
      if (child.kind === "symlink" || expected.has(path.posix.basename(child.relative)) || testPaths.has(child.relative)) continue;
      if (child.kind !== "file" || !isCodeFile(child.relative)) continue;
      if (node.allowFiles) continue;
      report({ ruleId: "STRUCTURE-006", relative: child.relative,
        message: `Executable source "${child.relative}" is not a declared child of closed architecture directory "${node.path}". Move it into a declared responsibility or declare that child.`,
        evidence: { path: child.relative, owner: node.path, declaredChildren: [...expected].sort() } });
    }
  }

  if (featureRoot && !ignored(featureRoot, ignores) && visited.get(featureRoot)?.kind === "directory") {
    observedPaths.add(featureRoot);
    for (const child of directChildren(visited, featureRoot)) {
      if (child.kind !== "directory") continue;
      const name = path.posix.basename(child.relative);
      if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(name) && !["__proto__", "constructor", "prototype"].includes(name)) continue;
      report({ ruleId: "STRUCTURE-007", relative: child.relative,
        message: `Feature directory "${name}" cannot be represented by the configured architecture profile. Rename it to one clear name beginning with a letter, then update references to that feature.`,
        evidence: { path: child.relative, featureName: name, owner: scope.name } });
    }
  }

  const assets = scope.layers.assets ?? nodes.find((node) => node.role === "assets")?.path;
  if (assets && visited.get(assets)?.kind === "directory") {
    observedPaths.add(assets);
    for (const [relative, current] of visited) {
      if (!relative.startsWith(`${assets}/`) || current.kind !== "file" || !EXECUTABLE_EXTENSIONS.has(path.extname(relative).toLowerCase()) || testPaths.has(relative)) continue;
      report({ ruleId: "PLACEMENT-003", relative,
        message: `Executable source "${relative}" is inside the static assets tree. Keep assets limited to media and presentation resources; place behavior in the module layer that owns it.`,
        evidence: { path: relative, owner: assets } });
    }
  }
  onEvidence?.({ paths: [...observedPaths].sort(), coverage: snapshot.exists ? "observed" : "unknown" });
  return diagnostics;
}

const CODE_EXTENSIONS = new Set([
  ".cjs", ".cts", ".css", ".go", ".html", ".java", ".js", ".jsx", ".kt",
  ".mjs", ".mts", ".php", ".py", ".rb", ".rs", ".sass", ".scss", ".sh",
  ".svelte", ".ts", ".tsx", ".vue",
]);
const EXECUTABLE_EXTENSIONS = new Set([
  ".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx",
]);

function relativePath(root: string, absolute: string) {
  return path.relative(root, absolute).split(path.sep).join("/") || ".";
}

export function ignored(relative: string, patterns: readonly string[]): boolean {
  if (!relative || relative === ".") return false;
  let current = relative.replace(/\/$/, "");
  while (current && current !== ".") {
    const probe = current + "/__monoatlas_ignore_probe__";
    if (patterns.some((pattern) =>
      matchesPathGlob(current, pattern) ||
      matchesPathGlob(probe, pattern),
    )) return true;
    current = path.posix.dirname(current);
  }
  return false;
}

function isCodeFile(filename: string) {
  return CODE_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

function configuredEntrypoints(rules: object): readonly string[] {
  const configured = getRuleControl(rules, "BOUNDARY-007").options.entrypoints;
  return Array.isArray(configured) && configured.length > 0
    ? configured
    : DEFAULT_PUBLIC_ENTRYPOINTS;
}

function directChildren(entries: Entries, parent: string) {
  const prefix = parent.replace(/\/$/, "") + "/";
  return [...entries.entries()]
    .filter(([candidate]) => candidate.startsWith(prefix) && !candidate.slice(prefix.length).includes("/"))
    .map(([relative, entry]) => ({ relative, ...entry }));
}

function scanScope({ root, scope, ignores, reportSymlink, selection }: Pick<Context, "root" | "ignores" | "reportSymlink"> & { scope: string; selection?: RepositorySelection }) {
  const absoluteRoot = path.resolve(root);
  const absoluteScope = path.resolve(absoluteRoot, scope);
  const entries: Entries = new Map();
  const segments = path.relative(absoluteRoot, absoluteScope).split(path.sep).filter(Boolean);
  let current = absoluteRoot;

  for (const segment of segments) {
    current = path.join(current, segment);
    const relative = relativePath(absoluteRoot, current);
    let stats;
    try {
      stats = fs.lstatSync(current);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return { entries, exists: false };
      throw error;
    }
    if (stats.isSymbolicLink()) {
      entries.set(relative, { kind: "symlink", absolute: current });
      reportSymlink(relative);
      return { entries, exists: false };
    }
    if (!stats.isDirectory()) {
      entries.set(relative, { kind: "file", absolute: current });
      return { entries, exists: false };
    }
    entries.set(relative, { kind: "directory", absolute: current });
  }

  const visit = (relative: string, absolute: string) => {
    if (ignored(relative, ignores)) return;
    for (const dirent of fs.readdirSync(absolute, { withFileTypes: true })) {
      const childAbsolute = path.join(absolute, dirent.name);
      const childRelative = relativePath(absoluteRoot, childAbsolute);
      if (ignored(childRelative, ignores)) continue;
      if (selection && !selection.classify(childRelative, { directory: dirent.isDirectory() }).visible &&
          !(dirent.isDirectory() && selection.mayTraverse(childRelative))) continue;
      if (dirent.isSymbolicLink()) {
        entries.set(childRelative, { kind: "symlink", absolute: childAbsolute });
        reportSymlink(childRelative);
      } else if (dirent.isDirectory()) {
        entries.set(childRelative, { kind: "directory", absolute: childAbsolute });
        visit(childRelative, childAbsolute);
      } else if (dirent.isFile()) {
        entries.set(childRelative, { kind: "file", absolute: childAbsolute });
      }
    }
  };
  visit(scope, absoluteScope);
  return { entries, exists: true };
}

function testFile(filename: string, settings: ReferenceSettings, root: string) {
  return classifyTestFile(filename, settings, root) !== null;
}

function testOnlySubtree(relative: string, entries: Entries, settings: ReferenceSettings, root: string) {
  let hasTestCode = false;
  for (const [filename, entry] of entries) {
    if (!filename.startsWith(relative + "/") || entry.kind !== "file" || !isCodeFile(filename)) continue;
    if (!testFile(entry.absolute, settings, root)) return false;
    hasTestCode = true;
  }
  return hasTestCode;
}

function requiredNode(node: ModelNode) {
  return node.required === true || node.presence === "required";
}

function featureEntrypointRequirement(node: ModelNode) {
  return node.requirement === "feature-entrypoint";
}

function enforceableNode(node: ModelNode) {
  return !(node.kind === "file" && node.presence === "illustrative");
}

function hasRealDirectory(root: string, relative: string, entries: Entries) {
  let current = "";
  for (const segment of relative === "." ? [] : relative.split("/")) {
    current = current ? current + "/" + segment : segment;
    const entry = entries.get(current);
    if (entry) {
      if (entry.kind !== "directory") return false;
      continue;
    }
    try {
      if (!fs.lstatSync(path.resolve(root, current)).isDirectory()) return false;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
      throw error;
    }
  }
  try {
    return fs.lstatSync(root).isDirectory();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

function hasSymlinkAncestor(relative: string, entries: Entries) {
  let current = path.posix.dirname(relative);
  while (current !== ".") {
    const entry = entries.get(current);
    if (entry?.kind === "symlink") return true;
    current = path.posix.dirname(current);
  }
  return false;
}

function checkRequiredNodes(nodes: ModelNode[], {
  entries,
  ignores,
  root,
  source,
  observe,
  report,
  reportSymlink,
  isEnabled,
}: Context) {
  const reportRequiredSymlinkKind = (node: ModelNode) => {
    const kind = node.kind;
    report({
      ruleId: "STRUCTURE-004",
      relative: node.path,
      message: `Required architecture ${kind} "${node.path}" exists as a symbolic link, not a real ${kind}. Replace it with a real ${kind} inside this repository.`,
      evidence: { path: node.path, expected: kind, actual: "symlink", role: node.role },
    });
  };

  for (const node of nodes) {
    if (!requiredNode(node) || ignored(node.path, ignores)) continue;
    if (!isEnabled("STRUCTURE-004", node.path) && !isEnabled("STRUCTURE-003", node.path)) continue;

    const parent = path.posix.dirname(node.path);
    const parentIsReal = hasRealDirectory(root, parent, entries);
    if (node.path !== source && (ignored(parent, ignores) || !parentIsReal)) continue;
    if (node.path === source && !parentIsReal && hasSymlinkAncestor(node.path, entries)) continue;
    const current = entries.get(node.path) ?? (parentIsReal ? inspectEntry(root, node.path) : null);
    if (node.kind === "directory") {
      if (current?.kind === "symlink") {
        reportSymlink(node.path);
        reportRequiredSymlinkKind(node);
        continue;
      }
      if (current?.kind === "directory") {
        observe(node.path);
        continue;
      }
      if (current) {
        report({
          ruleId: "STRUCTURE-004",
          relative: node.path,
          message: current.kind === "file"
            ? 'Required architecture folder "' + node.path + '" exists as a file. Replace it with a directory so this owned boundary can contain its code.'
            : `Required architecture folder "${node.path}" exists as a non-directory filesystem entry. Replace it with a directory so this owned boundary can contain its code.`,
          evidence: { path: node.path, expected: "directory", actual: current.kind, role: node.role },
        });
        continue;
      }

      const selected = node.provenance?.findLast((origin) => origin.kind !== "blueprint");
      const reason = selected
        ? ` Selected ${selected.kind} "${selected.id}"${"value" in selected && selected.value ? ` = ${selected.value}` : ""} assigns this boundary to the feature.`
        : "";
      const detail = node.description ? ` Responsibility: ${node.description}` : "";
      report({
        ruleId: "STRUCTURE-004",
        relative: node.path,
        message: `Required architecture folder "${node.path}" is missing.${reason} Create the declared directory and place the code it owns there.${detail}`,
        evidence: { path: node.path, expected: "directory", provenance: node.provenance ?? [],
          ...(node.module ? { module: node.module } : {}), ...(node.policyIds ? { policyIds: node.policyIds } : {}) },
      });
      continue;
    }

    if (node.kind !== "file" || featureEntrypointRequirement(node)) continue;
    if (node.requirement === "application-entrypoint") {
      const alternatives = seedRuntimeCatalog["react-vite"].applicationEntrypoints.map((name) => `${parent}/${name}`);
      const existing = alternatives.find((name) => !ignored(name, ignores) &&
        (entries.get(name) ?? inspectEntry(root, name))?.kind === "file");
      if (existing) { observe(existing); continue; }
    }
    if (current?.kind === "symlink") {
      reportSymlink(node.path);
      reportRequiredSymlinkKind(node);
      continue;
    }
    if (current?.kind === "file") {
      observe(node.path);
      continue;
    }

    const actual = current?.kind;
    report({
      ruleId: "STRUCTURE-004",
      relative: node.path,
      message: actual
        ? `Required architecture file "${node.path}" exists as a ${actual === "directory" ? "directory" : "non-file filesystem entry"}. Replace it with a file so this declared ${node.role} module occupies its configured path.`
        : node.requirement === "application-entrypoint"
          ? `The application bootstrap is missing from "${parent}". Provide ${seedRuntimeCatalog["react-vite"].applicationEntrypoints.join(" or ")} there to compose the React application.`
          : `Required architecture file "${node.path}" is missing. Create this declared ${node.role} file under the existing "${parent}" directory.`,
      evidence: { path: node.path, expected: "file", ...(actual ? { actual } : {}), role: node.role,
        ...(node.provenance ? { provenance: node.provenance } : {}),
        ...(node.module ? { module: node.module } : {}), ...(node.policyIds ? { policyIds: node.policyIds } : {}) },
    });
  }
}

function inspectEntry(root: string, relative: string): Entry | null {
  try {
    const absolute = path.resolve(root, relative);
    const stats = fs.lstatSync(absolute);
    return {
      kind: stats.isSymbolicLink() ? "symlink" : stats.isDirectory() ? "directory" : stats.isFile() ? "file" : "other",
      absolute,
    };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

function expectedChildren(node: ModelNode, modelByPath: Map<string, ModelNode>) {
  return [...modelByPath.values()].filter((candidate) =>
    candidate.path.startsWith(node.path + "/") &&
    !candidate.path.slice(node.path.length + 1).includes("/"),
  );
}

function extensionGuidance(relative: string, architecture: ReturnType<typeof createReferenceArchitecture>["architecture"], features: string, source: string) {
  if (!relative.startsWith(features + "/")) return "";
  const featureName = relative.slice(features.length + 1).split("/")[0];
  const feature = `${features}/${featureName}`;
  const anchors: Record<string, string> = { source, features, feature, featureName,
    ...Object.fromEntries(Object.entries(architecture.layers).map(([role, name]) => [role, `${feature}/${name}`])) };
  for (const [id, definition] of Object.entries(architectureDecisionCatalog.extensions)) {
    if (!definition.nodes.some((node) => node.path.replace(/\{([^}]+)\}/g, (_, anchor: string) => anchors[anchor] ?? `{${anchor}}`) === relative)) continue;
    const required = new Set<string>();
    const add = (key: string) => {
      for (const dependency of extensionRequirements(architectureDecisionCatalog.extensions[key])) add(dependency);
      required.add(key);
    };
    add(id);
    const choices = [...required].map((key) => `architecture.features.${featureName}.extensions.${key}: true`).join("; ");
    return `This directory belongs to the optional "${definition.label}" responsibility. If that responsibility is part of this feature's intended design, declare it explicitly (${choices}) and keep its code here. Otherwise review why this code was added; do not relocate it into an unrelated responsibility merely to satisfy the folder check.`;
  }
  return "";
}

function structureMessage(node: ModelNode, child: Entry & { relative: string }, names: string[], featureName: string, guidance: string) {
  const name = path.posix.basename(child.relative);
  if (node.role === "source") {
    return 'Source root "' + node.path + '" has an undeclared ' + child.kind + ' "' + name +
      '". Put production code under app, shared, or a feature in features/ according to its owner; declared top-level folders are ' +
      (names.join(", ") || "none") + ".";
  }
  if (node.role === "feature") {
    const owner = 'Feature "' + featureName + '"';
    if (child.kind === "directory") {
      return owner + ' has no declared layer named "' + name +
        '". Place its production code in the existing layer that owns its responsibility: domain for business rules, application for use cases and ports, infrastructure for adapters, ui for presentation, or composition for wiring. Declared feature layers are ' +
        (names.join(", ") || "none") + ".";
    }
    return owner + " has production code directly at its root. Put it in the layer that owns its responsibility (" +
      (names.join(", ") || "the declared feature layers") + ").";
  }
  return 'Path "' + node.path + '" is a closed architectural boundary and has no declared ' +
    child.kind + ' "' + name + '". ' +
    (guidance || (
    (names.length ? "Declared children are " + names.join(", ") + ". " : "No direct child is declared here. ") +
    "Place the code in the declared child whose responsibility matches it."));
}

function checkAssetsPlacement(modelNodes: readonly ModelNode[], entries: Entries, absoluteRoot: string,
paths: Required<ReferenceSettings>["paths"], testing: Required<ReferenceSettings>["testing"],
observe: Context["observe"], report: Context["report"]) {
  const assetsNode = modelNodes.find((node) => node.role === "assets");
  if (assetsNode && entries.get(assetsNode.path)?.kind === "directory") {
    observe(assetsNode.path);
    for (const [relative, entry] of entries) {
      if (
        entry.kind !== "file" ||
        !relative.startsWith(assetsNode.path + "/") ||
        !EXECUTABLE_EXTENSIONS.has(path.extname(relative).toLowerCase()) ||
        testFile(entry.absolute, { root: absoluteRoot, paths, testing }, absoluteRoot)
      ) continue;
      observe(relative);
      report({
        ruleId: "PLACEMENT-003",
        relative,
        message: 'Executable source file "' + relative + '" is inside the static assets tree. Keep assets limited to media and presentation resources; place application behavior in app or in the feature layer that owns it.',
        evidence: { path: relative, owner: assetsNode.path, extensions: [...EXECUTABLE_EXTENSIONS] },
      });
    }
  }
}

export function inspectReferenceStructure({ architecture, paths, testing, ignores, rules, root: absoluteRoot,
  observe, report, reportSymlink, isEnabled, selection, isUntouchedTemplate }: Required<Omit<ReferenceSettings, "architecture">> & {
    architecture: NonNullable<ReferenceSettings["architecture"]>;
    selection?: RepositorySelection;
    isUntouchedTemplate: Parameters<typeof auditUntouchedOptionalSeedTemplates>[0]["isUntouchedTemplate"];
  } & Pick<Context, "observe" | "report" | "reportSymlink" | "isEnabled">): void {
  const reference = createReferenceArchitecture({ architecture, paths, featureName: "reference" });
  const modelNodes = reference.nodes.filter((node) => !node.template && enforceableNode(node));
  const source = modelNodes.find((node) => node.role === "source")?.path;
  const features = modelNodes.find((node) => node.role === "features")?.path;
  if (!source || !features) throw new Error("Reference architecture requires source and features roots.");
  const entrypoints = configuredEntrypoints(rules);
  const referenceFeature = features + "/reference";
  const baseNodes = modelNodes.filter((node) => node.path !== referenceFeature && !node.path.startsWith(referenceFeature + "/"));
  const sourceSnapshot = scanScope({ root: absoluteRoot, scope: source, ignores, reportSymlink, selection });
  const entries = sourceSnapshot.entries;
  for (const optionalScope of [paths.packages, paths.tests].filter((scope): scope is string => !!scope)) {
    const snapshot = scanScope({ root: absoluteRoot, scope: optionalScope, ignores, reportSymlink, selection });
    for (const [relative, entry] of snapshot.entries) entries.set(relative, entry);
  }

  const auditMarkers = (nodes: readonly ModelNode[], targetRoots: readonly string[]) => {
    if (selection?.status !== "git") return;
    const trackedPaths = new Set(selection.trackedPaths.map((tracked) => relativePath(absoluteRoot, path.resolve(absoluteRoot, tracked))));
    const declarations = nodes.filter((node) => !node.template && node.kind === "directory" && node.open !== false &&
      (node.required || node.presence === "required" || node.presence === "optional"))
      .map(({ path, role, presence, required }) => ({ path, role, kind: "directory" as const, presence, required }));
    for (const finding of auditTrackedArchitectureMarkers({
      targetRoots, declaredPaths: declarations,
      entries: [...entries].map(([entryPath, entry]) => ({ path: entryPath, kind: entry.kind })), trackedPaths,
    })) {
      report({ ruleId: "STRUCTURE-014", relative: finding.path,
        message: `Tracked architecture marker "${finding.path}" is redundant for declared ${finding.role ?? "directory"} path "${finding.directory}". Remove the marker after confirming the directory is preserved by its tracked contents or is optional.`,
        evidence: { path: finding.path, directory: finding.directory, role: finding.role, reason: finding.reason, tracked: true } });
    }
    const templateNodes = nodes.filter((node) => !node.template && node.kind === "file" && node.contentKind === "starter" &&
      node.presence === "optional" && targetRoots.some((target) => target === "." || node.path === target || node.path.startsWith(`${target}/`)));
    const templateEntries = templateNodes.flatMap(({ path: file }) => {
      const current = entries.get(file);
      if (current?.kind !== "file" || !trackedPaths.has(file)) return [];
      try { return [{ path: file, kind: "file" as const, content: fs.readFileSync(current.absolute, "utf8") }]; }
      catch { return []; }
    });
    for (const finding of auditUntouchedOptionalSeedTemplates({ declaredPaths: templateNodes, entries: templateEntries, trackedPaths, isUntouchedTemplate })) {
      report({ ruleId: "DEAD-006", relative: finding.path,
        message: `Optional ${finding.role} starter "${finding.path}" still matches versioned template "${finding.templateId}" exactly. Replace it with intended work or remove it after review; MonoAtlas does not delete files.`,
        evidence: { path: finding.path, role: finding.role, templateId: finding.templateId, templateVersion: finding.templateVersion, tracked: true, exactContent: true } });
    }
  };

  auditMarkers(baseNodes, [source]);

  checkRequiredNodes(baseNodes, {
    entries, ignores, root: absoluteRoot, source, observe, report, reportSymlink, isEnabled,
  });

  if (!sourceSnapshot.exists) {
    return;
  }

  checkAssetsPlacement(modelNodes, entries, absoluteRoot, paths, testing, observe, report);

  const settings = { root: absoluteRoot, paths, testing };
  const allNodes = new Map<string, ModelNode>(baseNodes.map((node) => [node.path, node]));
  const checkedRepositoryRequirements = new Set(baseNodes.filter(requiredNode).map((node) => node.path));
  const featuresEntry = entries.get(features);
  const featureRoots = featuresEntry?.kind === "directory"
    ? directChildren(entries, features).filter((entry) =>
        entry.kind === "directory" &&
        !testOnlySubtree(entry.relative, entries, settings, absoluteRoot),
      )
    : [];
  if (featuresEntry?.kind === "directory") observe(features);

  for (const featureRoot of featureRoots) {
    observe(featureRoot.relative);
    const featureName = path.posix.basename(featureRoot.relative);
    let featureReference;
    try {
      featureReference = createReferenceArchitecture({ architecture, paths, featureName });
    } catch (error) {
      report({
        ruleId: "STRUCTURE-007",
        relative: featureRoot.relative,
        message: 'Feature directory "' + featureName + '" cannot be represented by the configured reference profile: ' +
          (error instanceof Error ? error.message : String(error)) + ". Use a clear single folder name beginning with a letter so the feature can be named consistently in configuration and diagnostics.",
        evidence: { path: featureRoot.relative, featureName },
      });
      continue;
    }
    auditMarkers(featureReference.nodes, [featureRoot.relative]);
    const featureNodes = featureReference.nodes.filter((node) =>
      enforceableNode(node) &&
      (node.path === featureRoot.relative || node.path.startsWith(featureRoot.relative + "/")),
    );
    // A feature-local extension may activate a repository-owned base contract
    // (for example shared HTTP). Include it even when the feature template is off.
    const repositoryNodes = featureReference.nodes.filter((node) => node.owner === "repository" && enforceableNode(node));
    const addedRequirements = repositoryNodes.filter((node) => requiredNode(node) && !checkedRepositoryRequirements.has(node.path));
    for (const node of repositoryNodes) {
      if (!allNodes.has(node.path) || requiredNode(node)) allNodes.set(node.path, node);
    }
    for (const node of addedRequirements) checkedRepositoryRequirements.add(node.path);
    checkRequiredNodes(addedRequirements, { entries, ignores, root: absoluteRoot, source, observe, report, reportSymlink, isEnabled });
    for (const node of featureNodes) allNodes.set(node.path, node);

    checkRequiredNodes(featureNodes, { entries, ignores, root: absoluteRoot, source, observe, report, reportSymlink, isEnabled });

    const entrypointPaths = entrypoints.map((name) => featureRoot.relative + "/" + name);
    const foundEntrypoints = entrypointPaths
      .filter((name) => entries.get(name)?.kind === "file" && !ignored(name, ignores));
    if (foundEntrypoints.length > 0) {
      for (const name of foundEntrypoints) observe(name);
    } else {
      observe(featureRoot.relative);
    }
    if (foundEntrypoints.length === 0) {
      const expectedEntrypoint = entrypointPaths.find((name) => !ignored(name, ignores) && isEnabled("STRUCTURE-005", name));
      if (expectedEntrypoint) report({
        ruleId: "STRUCTURE-005",
        relative: expectedEntrypoint,
        message: `Feature "${featureName}" has no public entrypoint. Create the configured entry file "${expectedEntrypoint}" so other modules can depend on this feature through an intentional API.`,
        evidence: { feature: featureName, expectedPath: expectedEntrypoint, expectedEntrypoints: entrypoints },
      });
    }

    for (const entrypoint of entrypoints) {
      const target = featureRoot.relative + "/" + entrypoint;
      const segments = target.split("/");
      for (let index = featureRoot.relative.split("/").length + 1; index < segments.length; index += 1) {
        const prefix = segments.slice(0, index).join("/");
        if (!allNodes.has(prefix)) {
          allNodes.set(prefix, { path: prefix, kind: "directory", role: "public-api", open: false });
        }
      }
      if (!allNodes.has(target)) {
        allNodes.set(target, { path: target, kind: "file", role: "public-api", open: false });
      }
    }
  }

  function checkClosedBoundaries(source: string, features: string) {
    for (const node of allNodes.values()) {
      if (node.kind !== "directory" || node.open) continue;
      if (ignored(node.path, ignores) || entries.get(node.path)?.kind !== "directory") continue;
      observe(node.path);
      const expected = expectedChildren(node, allNodes);
      const expectedByName = new Map(expected.map((child) => [path.posix.basename(child.path), child]));
      const expectedNames = [...expectedByName.keys()].sort();

      for (const child of directChildren(entries, node.path)) {
        if (child.kind === "symlink" || ignored(child.relative, ignores)) continue;
        if (!isEnabled("STRUCTURE-006", child.relative) && !isEnabled("STRUCTURE-004", child.relative)) continue;
        observe(child.relative);
        const name = path.posix.basename(child.relative);
        const expectedNode = expectedByName.get(name);
        if (expectedNode) {
          const requiredKindAlreadyChecked = requiredNode(expectedNode) &&
            !featureEntrypointRequirement(expectedNode);
          if (child.kind !== expectedNode.kind && !requiredKindAlreadyChecked) {
            report({
              ruleId: "STRUCTURE-004",
              relative: child.relative,
              message: '"' + child.relative + '" is a ' + child.kind + ', but this path is declared as the ' +
                expectedNode.role + " " + expectedNode.kind + ". Use the declared kind so the boundary remains predictable.",
              evidence: { path: child.relative, role: expectedNode.role, expected: expectedNode.kind, actual: child.kind },
            });
          }
          continue;
        }
        if (node.allowFiles && child.kind === "file") continue;
        if (node.role === "features" && child.kind === "directory") continue;
        if (child.kind === "directory" && testOnlySubtree(child.relative, entries, settings, absoluteRoot)) continue;
        if (child.kind === "file" && testFile(child.absolute, settings, absoluteRoot)) continue;
        if (child.kind === "file" && !isCodeFile(name)) continue;

        report({
          ruleId: "STRUCTURE-006",
          relative: child.relative,
          message: structureMessage(node, child, expectedNames, path.posix.basename(node.path),
            extensionGuidance(child.relative, reference.architecture, features, source)),
          evidence: {
            path: child.relative,
            owner: node.path,
            ownerRole: node.role,
            declaredChildren: expectedNames,
            kind: child.kind,
            ...(node.provenance ? { provenance: node.provenance } : {}),
            ...(node.module ? { module: node.module } : {}),
            ...(node.policyIds ? { policyIds: node.policyIds } : {}),
          },
        });
      }
    }
  }
  checkClosedBoundaries(source, features);

}
