import fs from "node:fs";
import path from "node:path";

import type { LintFileObservationPort } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";

/** Only pass normalized, inventory-comparable paths through to the lint plan. */
export const lintFileObservationAdapter: LintFileObservationPort = {
  resolveLintFile(root, file, ignores) {
    const absolute = path.resolve(root, file);
    const relative = path.relative(root, absolute).split(path.sep).join("/");
    if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative) ||
        !/\.[cm]?[jt]sx?$/i.test(relative) || isIgnoredPath(relative, ignores)) return null;
    try {
      const expected = path.join(fs.realpathSync(root), relative);
      return fs.realpathSync(absolute) === expected && fs.statSync(absolute).isFile() ? relative : null;
    } catch {
      return null;
    }
  },
};
