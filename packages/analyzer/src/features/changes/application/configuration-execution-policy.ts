import { isArchitectureDefaultsConfig } from "#src/features/architecture/index.js";
import type { ChangeOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";
import { CONFIG_FILE_NAME, configurationGroupPath, configurationOwnerPath, isConfigFragmentPath } from "#src/features/configuration/index.js";

type Precondition = ChangePlan["preconditions"][number];

function structurallyAllowed(plan: ChangePlan, file: string, removing: boolean): boolean {
  if (!isArchitectureDefaultsConfig(plan.targetContract)) return false;
  const match = /^\.monoatlas\/config\/(applications|packages)\/([a-z][a-z0-9-]*)\.yaml$/.exec(file);
  if (!match) {
    return !removing && file === configurationGroupPath("testingSystem") &&
      plan.monorepoChange?.configurationPaths.some(([group]) => group === "testingSystem") === true;
  }
  const collection = match[1] as "applications" | "packages";
  const id = match[2];
  try { if (configurationOwnerPath(collection, id) !== file) return false; }
  catch { return false; }
  if (Object.hasOwn(plan.targetContract[collection] ?? {}, id) === removing) return false;
  if (plan.change.kind === "add-package") return !removing && collection === "packages" && id === plan.change.packageId;
  return plan.monorepoChange?.configurationPaths.some((keys) => keys.length === 2 && keys[0] === collection && keys[1] === id) === true;
}

export function configurationPatchIssue(plan: ChangePlan, operation: ChangeOperation,
  preconditions: ReadonlyMap<string, Precondition>, outputs: Set<string>): string | null {
  const files = operation.configurationFiles;
  if (files === undefined) return operation.configurationDirectories === undefined ? null : "Configuration directories require a reviewed file patch.";
  if (!Array.isArray(files) || !files.length) return "Configuration fragment operations require a non-empty reviewed file list.";
  const newFiles: string[] = [];
  for (const file of files) {
    const path = file?.path;
    if ((path !== CONFIG_FILE_NAME && !isConfigFragmentPath(path)) || outputs.has(path.toLowerCase())) {
      return "Configuration fragment paths must be unique and under .monoatlas/config/.";
    }
    const baseline = preconditions.get(path);
    if (file.sourceFingerprint === null && file.remove === undefined) {
      if (baseline?.kind !== "missing" || !structurallyAllowed(plan, path, false)) {
        return "A new fragment must be absent and belong to the reviewed owner or testing declaration.";
      }
      newFiles.push(path);
    } else if (baseline?.kind !== "file" || !/^sha256:[a-f0-9]{64}$/.test(file.sourceFingerprint ?? "") ||
        baseline.fingerprint !== file.sourceFingerprint || file.remove !== undefined && (file.remove !== true || !structurallyAllowed(plan, path, true))) {
      return "Configuration updates and removals require a matching source fingerprint and a reviewed declaration.";
    }
    outputs.add(path.toLowerCase());
  }
  const directories = operation.configurationDirectories ?? [];
  if (!Array.isArray(directories)) return "Expected a list of configuration directories.";
  for (const directory of directories) {
    if (![".monoatlas/config/applications", ".monoatlas/config/packages"].includes(directory) ||
        outputs.has(directory.toLowerCase()) || preconditions.get(directory)?.kind !== "missing" ||
        !newFiles.some((file) => file.startsWith(`${directory}/`))) return "A created configuration directory must contain a reviewed new owner fragment.";
    outputs.add(directory.toLowerCase());
  }
  return null;
}
