import path from "node:path";

import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Context, Settings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { packageForFile, packageForSpecifier } from "#src/features/repository/observations.js";
import { resolveEslintModule } from "#src/features/repository/typescript.js";

function inside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** The lint scope can contain just one owner. A dependency can still belong
 * to a different package in the repository's complete workspace model. */
export function internalImportMatcher(context: Context): ((specifier: string) => boolean) | null {
  const settings: Settings & {
    packageRoot?: string | null;
    workspacePackages?: { name: string; root: string }[];
  } = ruleSettings(context);
  const cwd = context.cwd ?? process.cwd();
  const root = settings.root ?? cwd;
  const filename = context.physicalFilename ?? context.filename;
  if (!filename || filename === "<input>" || filename === "<text>") return null;
  const source = path.resolve(cwd, filename);
  const configured = settings.packageRoot ?? settings.paths?.source;
  const ownerRoot = configured ? path.resolve(root, configured) : packageForFile(source, settings, cwd)?.root;
  if (!ownerRoot || !inside(ownerRoot, source)) return null;

  return (specifier: string) => {
    const target = resolveEslintModule(context, specifier, settings);
    const packages = settings.workspacePackages;
    if (target) {
      const file = path.resolve(cwd, target);
      if (inside(root, file) && !path.relative(root, file).split(path.sep).includes("node_modules")) {
        return inside(ownerRoot, file) || Boolean(packages?.some(pkg => inside(path.resolve(root, pkg.root), file)) ||
          packageForFile(file, settings, cwd));
      }
    }
    // Consumers may refer to a declared workspace by name before it is built.
    return Boolean(packages?.some(pkg => specifier === pkg.name || specifier.startsWith(pkg.name + "/")) ||
      packageForSpecifier(specifier, settings, cwd));
  };
}
