import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";

import { getRuleControl, isRuleEnabled } from "#src/config/rule-controls.js";
import { createDiagnostic } from "#src/core/diagnostic.js";
import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { architectureDecisionCatalog } from "#src/architecture/decisions.js";
import { extensionRequirements } from "#src/architecture/validate-catalog.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/repository/module-specifier-resolver.js";
import { classifyTestFile } from "#src/testing/test-policy.js";

export const REFERENCE_STRUCTURE_RULE_ID = "STRUCTURE-002";
const CODE_EXTENSIONS = new Set([
  ".cjs", ".cts", ".css", ".go", ".html", ".java", ".js", ".jsx", ".kt",
  ".mjs", ".mts", ".php", ".py", ".rb", ".rs", ".sass", ".scss", ".sh",
  ".svelte", ".ts", ".tsx", ".vue",
]);
const EXECUTABLE_EXTENSIONS = new Set([
  ".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx",
]);

function relativePath(root, absolute) {
  return path.relative(root, absolute).split(path.sep).join("/") || ".";
}

function ignored(relative, patterns) {
  if (!relative || relative === ".") return false;
  const probe = relative.replace(/\/$/, "") + "/__repoatlas_ignore_probe__";
  return patterns.some((pattern) =>
    minimatch(relative, pattern, { dot: true, matchBase: false }) ||
    minimatch(probe, pattern, { dot: true, matchBase: false }),
  );
}

function isCodeFile(filename) {
  return CODE_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

function configuredEntrypoints(rules) {
  const configured = getRuleControl(rules, "ARCH-007").options.entrypoints;
  return Array.isArray(configured) && configured.length > 0
    ? configured
    : DEFAULT_PUBLIC_ENTRYPOINTS;
}

function directChildren(entries, parent) {
  const prefix = parent.replace(/\/$/, "") + "/";
  return [...entries.entries()]
    .filter(([candidate]) => candidate.startsWith(prefix) && !candidate.slice(prefix.length).includes("/"))
    .map(([relative, entry]) => ({ relative, ...entry }));
}

function scanScope({ root, scope, ignores, reportSymlink }) {
  const absoluteRoot = path.resolve(root);
  const absoluteScope = path.resolve(absoluteRoot, scope);
  const entries = new Map();
  const segments = path.relative(absoluteRoot, absoluteScope).split(path.sep).filter(Boolean);
  let current = absoluteRoot;

  for (const segment of segments) {
    current = path.join(current, segment);
    const relative = relativePath(absoluteRoot, current);
    let stats;
    try {
      stats = fs.lstatSync(current);
    } catch (error) {
      if (error?.code === "ENOENT") return { entries, exists: false };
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

  const visit = (relative, absolute) => {
    if (ignored(relative, ignores)) return;
    for (const dirent of fs.readdirSync(absolute, { withFileTypes: true })) {
      const childAbsolute = path.join(absolute, dirent.name);
      const childRelative = relativePath(absoluteRoot, childAbsolute);
      if (ignored(childRelative, ignores)) continue;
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

function testFile(filename, settings, root) {
  return classifyTestFile(filename, settings, root) !== null;
}

function testOnlySubtree(relative, entries, settings, root) {
  let hasTestCode = false;
  for (const [filename, entry] of entries) {
    if (!filename.startsWith(relative + "/") || entry.kind !== "file" || !isCodeFile(filename)) continue;
    if (!testFile(entry.absolute, settings, root)) return false;
    hasTestCode = true;
  }
  return hasTestCode;
}

function expectedChildren(node, modelByPath) {
  return [...modelByPath.values()].filter((candidate) =>
    candidate.path.startsWith(node.path + "/") &&
    !candidate.path.slice(node.path.length + 1).includes("/"),
  );
}

function extensionGuidance(relative, architecture, features, source) {
  if (architecture.version !== 2 || !relative.startsWith(features + "/")) return "";
  const featureName = relative.slice(features.length + 1).split("/")[0];
  const feature = `${features}/${featureName}`;
  const anchors = { source, features, feature, featureName,
    ...Object.fromEntries(Object.entries(architecture.layers).map(([role, name]) => [role, `${feature}/${name}`])) };
  for (const [id, definition] of Object.entries(architectureDecisionCatalog.extensions)) {
    if (!definition.nodes.some((node) => node.path.replace(/\{([^}]+)\}/g, (_, anchor) => anchors[anchor] ?? `{${anchor}}`) === relative)) continue;
    const required = new Set();
    const add = (key) => {
      for (const dependency of extensionRequirements(architectureDecisionCatalog.extensions[key])) add(dependency);
      required.add(key);
    };
    add(id);
    const choices = [...required].map((key) => `architecture.features.${featureName}.extensions.${key}: true`).join("; ");
    return `This directory belongs to the optional "${definition.label}" responsibility. If that responsibility is part of this feature's intended design, declare it explicitly (${choices}) and keep its code here. Otherwise review why this code was added; do not relocate it into an unrelated responsibility merely to satisfy the folder check.`;
  }
  return "";
}

function structureMessage(node, child, names, featureName, guidance) {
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

export function checkReferenceStructure(config = {}, { onEvidence } = {}) {
  const {
    root = process.cwd(),
    architecture = null,
    paths = {},
    testing = {},
    ignores = [],
    rules = {},
  } = config;
  if (architecture === null || architecture === undefined) return [];

  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(rules, REFERENCE_STRUCTURE_RULE_ID);
  if (!control.enabled) return [];
  if (Object.keys(control.options).length > 0) {
    throw new TypeError("rules." + REFERENCE_STRUCTURE_RULE_ID + ".options does not accept options");
  }

  const diagnostics = [];
  const observedPaths = new Set();
  const observe = (relative) => {
    if (
      typeof relative === "string" &&
      !ignored(relative, ignores) &&
      isRuleEnabled(rules, REFERENCE_STRUCTURE_RULE_ID, relative, { root: absoluteRoot })
    ) {
      observedPaths.add(relative);
    }
  };
  const emitEvidence = () => {
    if (typeof onEvidence === "function") {
      const paths = [...observedPaths].sort();
      onEvidence({ paths, coverage: paths.length > 0 ? "observed" : "unknown" });
    }
  };
  const reportedSymlinks = new Set();
  const report = ({ relative, message, evidence }) => {
    if (ignored(relative, ignores)) return;
    if (!isRuleEnabled(rules, REFERENCE_STRUCTURE_RULE_ID, relative, { root: absoluteRoot })) return;
    observe(relative);
    diagnostics.push(createDiagnostic({
      ruleId: REFERENCE_STRUCTURE_RULE_ID,
      capability: "repository.structure.reference",
      provider: { id: "repoatlas", rule: "reference-structure", version: "1" },
      severity: control.severity ?? "error",
      certainty: "deterministic",
      location: { file: relative },
      message,
      evidence,
      fix: { available: false, automatic: false },
    }));
  };
  const reportSymlink = (relative) => {
    if (reportedSymlinks.has(relative)) return;
    reportedSymlinks.add(relative);
    report({
      relative,
      message: 'Path "' + relative + '" is a symbolic link. RepoAtlas checks the entry itself and does not follow links; replace it with a real file or directory inside this repository.',
      evidence: { path: relative, kind: "symbolic-link" },
    });
  };

  const reference = createReferenceArchitecture({ architecture, paths, featureName: "reference" });
  const modelNodes = reference.nodes.filter((node) => !node.template);
  const source = modelNodes.find((node) => node.role === "source").path;
  const features = modelNodes.find((node) => node.role === "features").path;
  const referenceFeature = features + "/reference";
  const baseNodes = modelNodes.filter((node) => node.path !== referenceFeature && !node.path.startsWith(referenceFeature + "/"));
  const sourceSnapshot = scanScope({ root: absoluteRoot, scope: source, ignores, reportSymlink });
  const entries = sourceSnapshot.entries;
  for (const optionalScope of [paths.packages, paths.tests].filter(Boolean)) {
    const snapshot = scanScope({ root: absoluteRoot, scope: optionalScope, ignores, reportSymlink });
    for (const [relative, entry] of snapshot.entries) entries.set(relative, entry);
  }

  const requiredRoots = baseNodes.filter((node) => node.kind === "directory" && node.required).map((node) => node.path);
  for (const required of requiredRoots) {
    if (ignored(required, ignores)) continue;
    if (!isRuleEnabled(rules, REFERENCE_STRUCTURE_RULE_ID, required, { root: absoluteRoot })) continue;
    const current = entries.get(required);
    if (current?.kind === "directory" || current?.kind === "symlink") {
      observe(required);
      continue;
    }
    if (current?.kind === "file") {
      report({
        relative: required,
        message: 'Required architecture folder "' + required + '" exists as a file. Replace it with a directory so this owned boundary can contain its code.',
        evidence: { path: required, expected: "directory", actual: "file" },
      });
      continue;
    }
    const parent = required.includes("/") ? required.slice(0, required.lastIndexOf("/")) : ".";
    const parentEntry = entries.get(parent);
    if (required !== source && parent !== "." && parentEntry?.kind !== "directory") continue;
    report({
      relative: required,
      message: 'Required architecture folder "' + required + '" is missing. Create this owned boundary; the reference profile uses it to keep application composition, shared code, and feature modules in predictable places.',
      evidence: { path: required, expected: "directory" },
    });
  }

  if (!sourceSnapshot.exists) {
    emitEvidence();
    return diagnostics;
  }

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
        relative,
        message: 'Executable source file "' + relative + '" is inside the static assets tree. Keep assets limited to media and presentation resources; place application behavior in app or in the feature layer that owns it.',
        evidence: { path: relative, owner: assetsNode.path, extensions: [...EXECUTABLE_EXTENSIONS] },
      });
    }
  }

  const entrypoints = configuredEntrypoints(rules);
  const settings = { root: absoluteRoot, paths, testing };
  const allNodes = new Map(baseNodes.map((node) => [node.path, node]));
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
        relative: featureRoot.relative,
        message: 'Feature directory "' + featureName + '" cannot be represented by the configured reference profile: ' +
          error.message + ". Use a clear single folder name beginning with a letter so the feature can be named consistently in configuration and diagnostics.",
        evidence: { path: featureRoot.relative, featureName },
      });
      continue;
    }
    const featureNodes = featureReference.nodes.filter((node) =>
      node.path === featureRoot.relative || node.path.startsWith(featureRoot.relative + "/"),
    );
    for (const node of featureNodes) allNodes.set(node.path, node);

    for (const node of featureNodes) {
      if (node.kind !== "directory" || !node.required || entries.has(node.path)) continue;
      const parent = path.posix.dirname(node.path);
      if (entries.get(parent)?.kind !== "directory") continue;
      observe(node.path);
      const selected = node.provenance?.findLast((origin) => origin.kind !== "blueprint");
      const reason = selected ? ` Selected ${selected.kind} "${selected.id}"${selected.value ? ` = ${selected.value}` : ""} assigns this boundary to the feature.` : "";
      report({
        relative: node.path,
        message: `Required architecture folder "${node.path}" is missing.${reason} Create the declared directory and place the code it owns there. Responsibility: ${node.description}`,
        evidence: { path: node.path, expected: "directory", provenance: node.provenance ?? [],
          ...(node.module ? { module: node.module } : {}), ...(node.policyIds ? { policyIds: node.policyIds } : {}) },
      });
    }

    const entrypointPaths = entrypoints.map((name) => featureRoot.relative + "/" + name);
    const foundEntrypoints = entrypointPaths
      .filter((name) => entries.get(name)?.kind === "file" && !ignored(name, ignores));
    if (foundEntrypoints.length > 0) {
      for (const name of foundEntrypoints) observe(name);
    } else {
      observe(featureRoot.relative);
    }
    if (foundEntrypoints.length === 0) {
      report({
        relative: featureRoot.relative,
        message: 'Feature "' + featureName + '" has no public entrypoint. Add one of the configured ARCH-007 entrypoints (' +
          entrypoints.join(", ") + ") so other modules can depend on this feature through an intentional API.",
        evidence: { feature: featureName, expectedEntrypoints: entrypoints },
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

  for (const node of allNodes.values()) {
    if (node.kind !== "directory" || node.open) continue;
    if (ignored(node.path, ignores) || entries.get(node.path)?.kind !== "directory") continue;
    observe(node.path);
    const expected = expectedChildren(node, allNodes);
    const expectedByName = new Map(expected.map((child) => [path.posix.basename(child.path), child]));
    const expectedNames = [...expectedByName.keys()].sort();

    for (const child of directChildren(entries, node.path)) {
      if (child.kind === "symlink" || ignored(child.relative, ignores)) continue;
      if (!isRuleEnabled(rules, REFERENCE_STRUCTURE_RULE_ID, child.relative, { root: absoluteRoot })) continue;
      observe(child.relative);
      const name = path.posix.basename(child.relative);
      const expectedNode = expectedByName.get(name);
      if (expectedNode) {
        if (child.kind !== expectedNode.kind) {
          report({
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

  emitEvidence();
  return diagnostics;
}
