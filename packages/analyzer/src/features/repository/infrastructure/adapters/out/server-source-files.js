import path from "node:path";

import { serverPathInside } from "#src/features/architecture/domain/server-architecture.js";
import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/adapters/out/test-policy.js";

const sourceExtensions = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".mts", ".cjs", ".cts"]);
const join = (root, child) => root === "." ? child : `${root}/${child}`;

/** Match route inspection and check on application ownership, ignores and test classification. */
export function selectServerSourceFiles({ root, app, inventory, tooling, testingSystem }) {
  const ownerFiles = inventory.files.filter((file) => file.owner?.applicationId === app.id &&
    ["application", "business-unit"].includes(file.owner.kind) && file.workspaceId === app.workspaceId &&
    serverPathInside(app.root, file.path) && sourceExtensions.has(path.extname(file.path).toLowerCase()) &&
    !isIgnoredPath(file.path, tooling.ignores ?? []));
  const files = [...new Set(ownerFiles.map((file) => file.path))].sort();
  const testsRoot = app.paths?.tests ?? join(app.root, app.architecture?.directories?.tests ?? "tests");
  const testing = { ...tooling.testing, roots: [...(tooling.testing?.roots ?? [])] };
  if (!testingSystem) {
    for (const testRoot of [testsRoot, `${testsRoot}/modules`]) {
      if (!testing.roots.some((entry) => entry.path === testRoot ||
        entry.ownership === "external" && serverPathInside(entry.path, testRoot))) {
        testing.roots.push({ path: testRoot, ownership: "mirrored" });
      }
    }
  }
  const settings = testingSystem ? { root, testingSystem } : { root, testing, paths: {
    tests: testsRoot, features: app.paths?.units ?? join(app.root, app.architecture?.directories?.units ?? "src/modules"),
  } };
  const classifications = new Map(ownerFiles.map((file) => [file.path,
    classifyTestFile(path.resolve(root, file.path), settings, root)]));
  const testPaths = ownerFiles.filter((file) => file.testOnly || classifications.get(file.path)).map((file) => file.path);
  const testOwners = Object.fromEntries(testPaths.map((file) => {
    const classification = classifications.get(file);
    const unit = classification?.kind === "module" ? app.units.find((entry) => entry.id === classification.feature.name) : null;
    return [file, unit?.id ?? null];
  }));
  const testFiles = new Set(testPaths);
  return { ownerFiles, files, testPaths, testOwners, testFiles, productionFiles: files.filter((file) => !testFiles.has(file)) };
}
