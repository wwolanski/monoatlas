import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";

export const r0ScenarioManifest = Object.freeze({
  apiVersion: "monoatlas.r0-corpus-scenarios/v1",
  current: [
    { id: "client-seed-positive", expected: "pass", evidence: "The client is generated through the public React/Vite seed API." },
    { id: "shared-domain-helper-positive", expected: "pass", rule: "BOUNDARY-014", evidence: "A pure helper in shared/lib is analyzed without messages from the current boundary executor." },
    { id: "client-boundary-014-negative", expected: "violation", rule: "BOUNDARY-014", evidence: "A feature domain module imports zustand." },
    { id: "workspace-topology", expected: "structure-only", evidence: "Manifests and explicit dependencies are inspected; no workspace graph result is claimed." },
  ],
  future: [
    { id: "package-workspace-resolution", firstStage: "R2", evidence: "Contracts and pure workspace exports, phantom dependencies, and install-time resolution." },
    { id: "adoption-private-import", firstStage: "R2", evidence: "The adoption variant imports the private pure package source path." },
    { id: "server-architecture", firstStage: "R4", evidence: "Server roles and module boundaries." },
    { id: "server-fastify-runtime", firstStage: "R5", evidence: "Fastify routes, lifecycle, typecheck, and runtime integration." },
  ],
});

const files = {
  "packages/contracts/package.json": JSON.stringify({
    name: "@r0/contracts", version: "0.0.0", private: true, type: "module",
    exports: { ".": "./index.js" },
  }, null, 2) + "\n",
  "packages/contracts/index.js": 'export const ORDER_STATUS = Object.freeze({ open: "open", closed: "closed" });\n',
  "packages/pure/package.json": JSON.stringify({
    name: "@r0/pure", version: "0.0.0", private: true, type: "module",
    exports: { ".": "./index.js" },
    dependencies: { "@r0/contracts": "0.0.0" },
  }, null, 2) + "\n",
  "packages/pure/index.js": 'import { ORDER_STATUS } from "@r0/contracts";\n\nexport function orderLabel(status) {\n  return status === ORDER_STATUS.closed ? "Closed" : "Open";\n}\n',
  "packages/server/package.json": JSON.stringify({
    name: "@r0/server", version: "0.0.0", private: true, type: "module",
    dependencies: { "@r0/pure": "0.0.0", fastify: "5.12.7" },
    devDependencies: { "@typescript/native": "npm:typescript@7.0.2" },
  }, null, 2) + "\n",
  "packages/server/src/app.ts": 'import Fastify from "fastify";\nimport { orderLabel } from "@r0/pure";\n\nexport function buildServer() {\n  const app = Fastify();\n  app.get("/orders/:status", async (request) => ({ label: orderLabel((request.params as { status: string }).status) }));\n  return app;\n}\n',
  "apps/client/src/shared/lib/order-label.js": 'export function formatOrderLabel(label) {\n  return `Order: ${label}`;\n}\n',
};

function writeFile(root, relativePath, content) {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function replaceSeedTextOnce(source, search, replacement, description) {
  const first = source.indexOf(search);
  if (first < 0 || source.indexOf(search, first + search.length) >= 0) {
    throw new Error(`Expected exactly one ${description} in the generated React/Vite seed.`);
  }
  return source.slice(0, first) + replacement + source.slice(first + search.length);
}

function seedClient() {
  return createSeedProject(createSeedDesign({
    runtime: "react-vite",
    featureNames: ["orders"],
    applications: { client: { kind: "react-client", root: "apps/client" } },
    architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" } },
  }));
}

function materializeVariant(root, variant) {
  fs.mkdirSync(root, { recursive: true });
  for (const entry of seedClient().entries) {
    if (entry.kind === "directory") fs.mkdirSync(path.join(root, entry.path), { recursive: true });
    else if (entry.kind === "file") writeFile(root, entry.path, entry.content);
  }
  for (const [relativePath, content] of Object.entries(files)) writeFile(root, relativePath, content);

  const packagePath = path.join(root, "package.json");
  const rootPackage = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  const clientPackagePath = path.join(root, "apps/client/package.json");
  const clientPackage = JSON.parse(fs.readFileSync(clientPackagePath, "utf8"));
  clientPackage.name = "@r0/client";
  clientPackage.version = "0.0.0";
  clientPackage.dependencies = { ...clientPackage.dependencies, "@r0/pure": "0.0.0" };
  writeFile(root, "apps/client/package.json", `${JSON.stringify(clientPackage, null, 2)}\n`);

  rootPackage.workspaces = ["apps/client", "packages/contracts", "packages/pure", "packages/server"];
  rootPackage.name = "monoatlas-r0-root";
  delete rootPackage.dependencies;
  fs.writeFileSync(packagePath, `${JSON.stringify(rootPackage, null, 2)}\n`);

  const appMainPath = path.join(root, "apps/client/src/app/main.ts");
  const seededMain = fs.readFileSync(appMainPath, "utf8");
  const withImports = replaceSeedTextOnce(seededMain,
    'import { createElement, Fragment, StrictMode } from "react";',
    'import { createElement, Fragment, StrictMode } from "react";\nimport { orderLabel } from "@r0/pure";\nimport { formatOrderLabel } from "@/shared/lib/order-label.js";',
    "React entry import");
  const appMain = replaceSeedTextOnce(withImports,
    'createElement("h1", null, "Your MonoAtlas project")',
    'createElement("h1", null, formatOrderLabel(orderLabel("open")))',
    "seed heading");
  const variantMain = variant === "adoption"
    ? replaceSeedTextOnce(appMain, 'from "@r0/pure"', 'from "@r0/pure/src/index.js"', "public pure package import")
    : appMain;
  fs.writeFileSync(appMainPath, variantMain);

  if (variant === "adoption") {
    writeFile(root, "apps/client/src/features/orders/domain/order-status.js",
      'import { create } from "zustand";\n\nexport const useOrderStatus = create(() => ({ status: "open" }));\n');
  }
  writeFile(root, "r0-scenarios.json", `${JSON.stringify(r0ScenarioManifest, null, 2)}\n`);
}

export function materializeR0Corpus(outputDirectory) {
  if (typeof outputDirectory !== "string" || outputDirectory.trim() === "") {
    throw new TypeError("Pass an explicit output directory for the generated corpus.");
  }
  const output = path.resolve(outputDirectory);
  if (fs.existsSync(output) && fs.readdirSync(output).length > 0) {
    throw new Error(`Output directory must be empty: ${output}`);
  }
  fs.mkdirSync(output, { recursive: true });
  materializeVariant(path.join(output, "reference"), "reference");
  materializeVariant(path.join(output, "adoption"), "adoption");
  return output;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = process.argv[2] ?? path.join(os.tmpdir(), "monoatlas-r0-corpus");
  console.log(materializeR0Corpus(output));
}
