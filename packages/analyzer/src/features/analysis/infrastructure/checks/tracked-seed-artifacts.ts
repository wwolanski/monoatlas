interface DeclaredArchitecturePath {
  path: string;
  kind: "file" | "directory";
  role?: string;
  presence?: "required" | "optional" | "illustrative" | "unknown";
  required?: boolean;
  contentKind?: string;
  templateId?: string;
  templateVersion?: number;
  description?: string;
}

interface ObservedArchitectureEntry {
  path: string;
  kind: "file" | "directory" | "symlink" | "other";
  content?: string;
}

interface TrackedMarkerFinding {
  path: string;
  directory: string;
  role?: string;
  reason: "directory-has-other-children" | "optional-empty-directory";
}

interface UntouchedSeedTemplateFinding {
  path: string;
  role: string;
  templateId: string;
  templateVersion: number;
}

/**
 * Find tracked `.gitkeep` files that no longer preserve a declared empty path.
 * The caller supplies only resolved architecture nodes and entries in selected
 * target roots; this deliberately does not infer architecture from directory names.
 */
export function auditTrackedArchitectureMarkers(input: {
  targetRoots: readonly string[];
  declaredPaths: readonly DeclaredArchitecturePath[];
  entries: readonly ObservedArchitectureEntry[];
  trackedPaths: ReadonlySet<string>;
}): TrackedMarkerFinding[] {
  const { targetRoots, declaredPaths, entries, trackedPaths } = input;
  const paths = new Set(entries.map(({ path }) => path));
  const findings: TrackedMarkerFinding[] = [];

  for (const entry of entries) {
    if (entry.kind !== "file" || !entry.path.endsWith("/.gitkeep") || !trackedPaths.has(entry.path)) continue;
    const directory = entry.path.slice(0, -"/.gitkeep".length);
    if (!targetRoots.some((root) => root === "." || directory === root || directory.startsWith(`${root}/`))) continue;
    const directoryDeclaration = declaredPaths.find(({ path, kind }) => path === directory && kind === "directory") ??
      declaredPaths.find(({ path, kind }) => kind === "directory" && path.startsWith(`${directory}/`) &&
        [...trackedPaths].some((tracked) => paths.has(tracked) && tracked.startsWith(`${path}/`)));
    if (!directoryDeclaration) continue;

    const hasOtherChildren = [...trackedPaths].some((path) => path !== entry.path && paths.has(path) && path.startsWith(`${directory}/`));
    if (hasOtherChildren) {
      findings.push({ path: entry.path, directory, ...(directoryDeclaration.role ? { role: directoryDeclaration.role } : {}), reason: "directory-has-other-children" });
      continue;
    }

    const required = directoryDeclaration?.required === true || directoryDeclaration?.presence === "required";
    if (!required) findings.push({ path: entry.path, directory, ...(directoryDeclaration.role ? { role: directoryDeclaration.role } : {}), reason: "optional-empty-directory" });
  }

  return findings.sort((left, right) => left.path.localeCompare(right.path));
}

/** Identify only exact tracked contents for optional, versioned comment templates. */
export function auditUntouchedOptionalSeedTemplates(input: {
  declaredPaths: readonly DeclaredArchitecturePath[];
  entries: readonly ObservedArchitectureEntry[];
  trackedPaths: ReadonlySet<string>;
  isUntouchedTemplate: (input: { templateId: string; templateVersion: number; role: string; description: string; content: string }) => boolean;
}): UntouchedSeedTemplateFinding[] {
  const entries = new Map(input.entries.map((entry) => [entry.path, entry]));
  const findings: UntouchedSeedTemplateFinding[] = [];
  for (const node of input.declaredPaths) {
    if (node.kind !== "file" || node.presence !== "optional" || node.contentKind !== "starter" ||
        !node.templateId || !Number.isInteger(node.templateVersion) || !node.role || !node.description ||
        node.path.endsWith(".d.ts") || !input.trackedPaths.has(node.path)) continue;
    const entry = entries.get(node.path);
    if (entry?.kind !== "file" || typeof entry.content !== "string") continue;
    if (input.isUntouchedTemplate({ templateId: node.templateId, templateVersion: node.templateVersion!,
      role: node.role, description: node.description, content: entry.content })) {
      findings.push({ path: node.path, role: node.role, templateId: node.templateId, templateVersion: node.templateVersion! });
    }
  }
  return findings.sort((left, right) => left.path.localeCompare(right.path));
}
