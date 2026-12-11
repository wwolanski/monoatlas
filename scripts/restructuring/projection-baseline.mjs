import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSeedDesign, createSeedProject, getSeedCatalogFingerprint } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, seedWorkspace } from "@monoatlas/analyzer/workspace";

const APPLICATIONS = { client: { kind: "react-client", root: "client" } };
const RENAMED_LAYERS = {
  domain: "model",
  application: "use-cases",
  infrastructure: "adapters",
  ui: "ui",
  composition: "assembly",
};
const hash = (value) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const canonicalJson = (value) => JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item);
const digest = (value) => hash(canonicalJson(value));
const entryPreviewFields = ["path", "kind", "nodeId", "owner", "role", "contentKind", "presence"];
const seedEntryFields = [
  "path", "kind", "nodeId", "owner", "role", "contentKind", "presence", "shortProvenanceOrNull",
  "contentFingerprintOrNull", "contentSha256OrNull", "metadataSha256",
];
const largeOperationFields = new Set(["before", "after", "content", "contents"]);
const hashedPlanSections = ["comparison", "targetContract", "choices", "boundaries", "moduleBoundaries", "policies",
  "repositoryRequirements", "stateChange", "portTransition", "contractTransition", "libraryIntegration", "impact", "limitations", "preconditions"];

const seedScenarios = [
  ...[false, true].map((enabled) => ({
    id: enabled ? "ports-and-adapters-injected-operation" : "lightweight-injected-operation",
    options: { featureNames: ["orders"], applications: APPLICATIONS,
      architecture: { extensions: { "ports-and-adapters": enabled, "backend-integration": enabled } },
      selection: { starters: false, examples: [{ id: "injected-operation", owner: "orders" }] } },
  })),
  {
    id: "react-starters-off",
    options: {
      featureNames: ["orders"], applications: APPLICATIONS,
      selection: { starters: false, examples: [] },
    },
  },
  {
    id: "react-starters-on",
    options: {
      featureNames: ["orders"], applications: APPLICATIONS,
      selection: { starters: true, examples: [] },
    },
  },
  {
    id: "react-state-example",
    options: {
      featureNames: ["orders"], applications: APPLICATIONS,
      architecture: {
        extensions: { "ui-state": true },
        decisions: {
          "ui-state-engine": "react", "ui-state-binding": "hooks", "ui-state-access": "actions",
          "ui-state-selectors": "directory", "ui-state-actions": "directory",
        },
      },
      selection: { starters: true, examples: [{ id: "product-filters", owner: "orders" }] },
    },
  },
  {
    id: "renamed-paths-and-feature-overrides",
    options: {
      featureNames: ["catalog", "orders"],
      applications: { storefront: { kind: "react-client", root: "web/storefront" } },
      paths: { packages: "modules" },
      architecture: {
        layers: RENAMED_LAYERS,
        extensions: { "backend-integration": true, "server-cache": true },
        decisions: { "server-cache-library": "tanstack-query" },
        features: { catalog: { decisions: { "server-cache-library": "none" } } },
      },
      selection: { starters: true, examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
    },
  },
  {
    id: "zustand-state-examples",
    options: {
      featureNames: ["orders"], applications: APPLICATIONS,
      architecture: {
        extensions: { "client-state": true, "ui-state": true },
        decisions: {
          "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions",
          "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-actions": "directory",
        },
      },
      selection: { starters: true, examples: [
        { id: "cart-state", owner: "orders" },
      ] },
    },
  },
  {
    id: "tanstack-query-example",
    options: {
      featureNames: ["orders"], applications: APPLICATIONS,
      architecture: {
        extensions: { "backend-integration": true, "server-cache": true },
        decisions: { "server-cache-library": "tanstack-query" },
      },
      selection: { starters: true, examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
    },
  },
  {
    id: "xstate-workflow-example",
    options: {
      featureNames: ["orders"], applications: APPLICATIONS,
      architecture: { extensions: { "workflow-state": true }, decisions: { "workflow-engine": "xstate" } },
      selection: { starters: true, examples: [{ id: "order-fulfillment", owner: "orders" }] },
    },
  },
  {
    id: "mixed-query-zustand-xstate",
    options: {
      featureNames: ["orders"], applications: { portal: { kind: "react-client", root: "apps/portal" } },
      paths: { packages: "packages" },
      architecture: {
        layers: RENAMED_LAYERS,
        extensions: {
          "backend-integration": true, "server-cache": true,
          "client-state": true, "ui-state": true, "workflow-state": true,
        },
        decisions: {
          "server-cache-library": "tanstack-query", "state-engine": "zustand", "state-binding": "hooks",
          "state-access": "actions", "ui-state-engine": "zustand", "ui-state-binding": "hooks",
          "ui-state-access": "actions", "ui-state-actions": "directory",
          "workflow-engine": "xstate",
        },
      },
      selection: { starters: true, examples: [
        { id: "cart-state", owner: "orders" },
        { id: "tanstack-query-orders", owner: "orders" }, { id: "order-fulfillment", owner: "orders" },
      ] },
    },
  },
];

const planScenarios = [
  ...[false, true].map((enabled) => ({
    id: enabled ? "disable-ports-and-adapters" : "enable-ports-and-adapters",
    seed: { featureName: "orders", applications: APPLICATIONS,
      architecture: { extensions: { "ports-and-adapters": enabled } },
      selection: { starters: false, examples: [] } },
    change: { kind: "configure-ports-and-adapters", scope: { kind: "application", applicationId: "client" }, feature: "orders", extensions: { "ports-and-adapters": !enabled } },
  })),
  {
    id: "add-feature",
    seed: { featureName: "orders", applications: APPLICATIONS, selection: { starters: false, examples: [] } },
    change: { kind: "add-feature", scope: { kind: "application", applicationId: "client" }, feature: "billing" },
  },
  {
    id: "organize-api",
    seed: {
      featureName: "orders", applications: APPLICATIONS,
      architecture: { extensions: { "backend-integration": true } },
      selection: { starters: false, examples: [] },
    },
    prepare(root) {
      write(root, "client/src/features/orders/infrastructure/api/orders.ts", "export const loadOrders = () => [];\n");
      write(root, "client/src/features/orders/application/list-orders.ts", 'import { loadOrders } from "../infrastructure/api/orders.js";\nexport const listOrders = () => loadOrders();\n');
      write(root, "client/src/features/billing/infrastructure/api/read-orders.ts", 'import { loadOrders } from "@/features/orders/infrastructure/api/orders.js";\nexport const readOrders = () => loadOrders();\n');
    },
    change: { kind: "organize-api", scope: { kind: "application", applicationId: "client" }, feature: "orders", decisions: { "api-operations": "read-write" } },
  },
  {
    id: "configure-state",
    seed: { featureName: "orders", applications: APPLICATIONS, selection: { starters: false, examples: [] } },
    change: { kind: "configure-state", scope: { kind: "application", applicationId: "client" }, feature: "orders", extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" } },
  },
  {
    id: "configure-library",
    seed: { featureName: "orders", applications: APPLICATIONS, selection: { starters: false, examples: [] } },
    change: {
      kind: "configure-library", scope: { kind: "application", applicationId: "client" }, feature: "orders",
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "server-cache-library": "tanstack-query" },
    },
  },
];

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents, "utf8");
}

function snapshotSeed(options) {
  const design = createSeedDesign(options);
  const project = createSeedProject(design);
  const entries = project.entries.map((entry) => {
    const { content, ...metadata } = entry;
    const preview = entryPreviewFields.map((field) => entry[field] ?? null);
    const provenance = entry.provenance;
    const shortProvenance = provenance && Buffer.byteLength(JSON.stringify(provenance)) <= 48 ? provenance : null;
    return [
      ...preview,
      shortProvenance,
      entry.contentFingerprint ?? null,
      typeof content === "string" ? hash(Buffer.from(content, "utf8")) : null,
      digest(metadata),
    ];
  });
  return {
    designSha256: digest(project.design),
    referencesSha256: digest(project.references),
    references: project.references.map((reference) => ({
      feature: reference.nodes.find((node) => node.role === "feature")?.owner,
      nodes: reference.nodes.length,
    })),
    fingerprint: project.fingerprint,
    projectionSha256: digest(project),
    entries,
  };
}

function snapshotOperation(operation) {
  return Object.fromEntries(Object.entries(operation).map(([key, value]) => [
    largeOperationFields.has(key) ? `${key}Sha256` : key,
    largeOperationFields.has(key) ? digest(value) : value,
  ]));
}

function snapshotPlan(plan) {
  const { id: originalId, ...originalBody } = plan;
  const originalIdVerified = originalId === digest(originalBody);
  if (!originalIdVerified) throw new Error(`Plan ${plan.change?.kind} has an ID that does not match its original body.`);

  const normalizedBody = { ...originalBody, root: "<ROOT>" };
  return {
    originalIdVerified,
    plan: {
      apiVersion: plan.apiVersion,
      change: plan.change,
      scope: plan.scope,
      root: "<ROOT>",
      executable: plan.executable,
      status: plan.status,
      ...(Object.hasOwn(plan, "requiresWork") ? { requiresWork: plan.requiresWork } : {}),
      fingerprints: plan.fingerprints,
      id: digest(normalizedBody),
      operations: plan.operations.map(snapshotOperation),
      tasks: plan.tasks,
      blockers: plan.blockers,
      sections: Object.fromEntries(hashedPlanSections.filter((field) => Object.hasOwn(plan, field))
        .map((field) => [`${field}Sha256`, digest(plan[field])])),
    },
  };
}

export function collectProjectionBaseline() {
  const seeds = Object.fromEntries(seedScenarios.map(({ id, options }) => [id, snapshotSeed(options)]));
  const plans = {};
  const roots = [];
  try {
    for (const scenario of planScenarios) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), `monoatlas-projection-${scenario.id}-`));
      roots.push(root);
      seedWorkspace(root, scenario.seed);
      scenario.prepare?.(root);
      plans[scenario.id] = snapshotPlan(planRepositoryChange({ root, change: scenario.change }));
    }
  } finally {
    for (const root of roots.reverse()) fs.rmSync(root, { recursive: true, force: true });
  }
  return JSON.parse(JSON.stringify({
    apiVersion: "monoatlas.projection-baseline/v1", catalogFingerprint: getSeedCatalogFingerprint(), seedEntryFields, seeds, plans,
  }));
}

function formatBaseline(value, depth = 0, key = null) {
  const indent = "  ".repeat(depth);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const rows = key === "entries";
    return `[\n${value.map((item) => `${"  ".repeat(depth + 1)}${rows ? JSON.stringify(item) : formatBaseline(item, depth + 1)}`).join(",\n")}\n${indent}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    return `{\n${entries.map(([name, item]) => `${"  ".repeat(depth + 1)}${JSON.stringify(name)}: ${formatBaseline(item, depth + 1, name)}`).join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

function run() {
  if (process.argv.length !== 3 || process.argv[2] !== "--write") {
    throw new Error("Regenerate the projection baseline explicitly with: node scripts/restructuring/projection-baseline.mjs --write");
  }
  const filename = fileURLToPath(new URL("../../packages/analyzer/tests/fixtures/restructuring/projections.json", import.meta.url));
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, `${formatBaseline(collectProjectionBaseline())}\n`, "utf8");
  process.stdout.write(`Wrote ${path.relative(process.cwd(), filename)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
