import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-type-locality-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const offline = process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1";
const feature = "client/src/features/orders";
let cli = path.join(repository, "packages/cli/bin/repoatlas.js");
let passed = false;

function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function write(relativePath, contents) {
  const target = path.join(consumer, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function command(args, status = 0) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, status));
}

function lintChecks(status = 1) {
  const result = command(["lint", "--checks-only"], status);
  assert.deepEqual(result.errors, [], "installed consumer checks must complete without provider errors");
  return result;
}

function lintEslint(status = 1) {
  const result = command(["lint", "--eslint-only"], status);
  assert.deepEqual(result.errors, [], "installed consumer ESLint checks must complete without provider errors");
  return result;
}

function diagnosticsFor(result, relativePath) {
  return result.diagnostics.filter(({ location }) => location?.file === relativePath);
}

function findings(result, relativePath, ruleId) {
  return diagnosticsFor(result, relativePath).filter(({ ruleId: actual }) => actual === ruleId);
}

function expectRule(result, relativePath, ruleId, present, message) {
  const matches = findings(result, relativePath, ruleId);
  assert.equal(matches.length > 0, present, `${message}; got ${JSON.stringify(matches)}`);
  return matches;
}

function pack(packageName) {
  const packagePath = path.join(repository, "packages", packageName);
  const output = run(npm, ["pack", "--json", "--pack-destination", scratch], packagePath);
  return path.join(scratch, JSON.parse(output)[0].filename);
}

function setRuleControl(ruleId, control) {
  const configPath = path.join(consumer, ".repoatlas/config.yaml");
  const requireFromAnalyzer = createRequire(path.join(repository, "packages/analyzer/package.json"));
  const { parse, stringify } = requireFromAnalyzer("yaml");
  const config = parse(fs.readFileSync(configPath, "utf8"));
  config.tooling.rules[ruleId] = control;
  fs.writeFileSync(configPath, stringify(config));
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  run(process.execPath, [cli, "seed", "--feature", "orders"], consumer);

  const tarballs = [pack("analyzer"), pack("cli")];
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs]);
  cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  assert.ok(fs.existsSync(cli), "acceptance must use the installed CLI tarball");

  const colocatedTypes = `${feature}/application/use-cases/order-query.types.ts`;
  const colocatedConsumer = `${feature}/application/use-cases/order-query.ts`;
  const orphanTypes = `${feature}/application/use-cases/orphan.types.ts`;
  const orphanSibling = `${feature}/application/use-cases/orphan.ts`;
  const singletonTypes = `${feature}/application/types/isolated-input.ts`;
  const singletonConsumer = `${feature}/application/use-cases/consume-isolated-input.ts`;
  const sharedTypes = `${feature}/application/use-cases/shared-contract.types.ts`;
  const sharedRootConsumerA = `${feature}/application/use-cases/read-shared-contract.ts`;
  const sharedRootConsumerB = `${feature}/composition/summarize-shared-contract.ts`;
  const sharedChildConsumer = `${feature}/ui/components/read-shared-child.ts`;
  const sharedPublic = `${feature}/application/use-cases/public-shape.ts`;
  const sharedPublicConsumerA = `${feature}/application/use-cases/use-public-shape.ts`;
  const sharedPublicConsumerB = `${feature}/composition/format-public-shape.ts`;
  const emptyDedicated = `${feature}/application/use-cases/empty-contract.types.ts`;
  const privateOnlyDedicated = `${feature}/application/use-cases/private-contract.types.ts`;

  write(colocatedTypes, `export interface OrderQuery { readonly id: string; }\n`);
  write(colocatedConsumer, `import type { OrderQuery } from "@/features/orders/application/use-cases/order-query.types.js";\n\nexport function readOrder(query: OrderQuery): string { return query.id; }\n`);
  write(orphanTypes, `export interface OrphanContract { readonly discarded: true; }\n`);
  write(orphanSibling, `export function orphanPlaceholder(): string { return "unused"; }\n`);
  write(singletonTypes, `export interface IsolatedInput { readonly token: string; }\n`);
  write(singletonConsumer, `import type { IsolatedInput } from "@/features/orders/application/types/isolated-input.js";\n\nexport function consumeIsolatedInput(input: IsolatedInput): string { return input.token; }\n`);
  write(sharedTypes, `type PrivateMetadata = { readonly traceId: string };\ntype PrivateMetadataAlias = PrivateMetadata;\n\nexport interface SharedOrder { readonly details: PrivateDetailsAlias; }\ntype PrivateDetailsAlias = SharedDetails;\nexport interface SharedDetails { readonly metadata: PrivateMetadataAlias; }\nexport interface UnrelatedHelper { readonly label: string; }\nexport interface UnusedSharedExport { readonly neverRead: true; }\n`);
  write(sharedRootConsumerA, `import type { SharedOrder } from "@/features/orders/application/use-cases/shared-contract.types.js";\nexport function readSharedOrder(order: SharedOrder): string { return order.details.metadata.traceId; }\n`);
  write(sharedRootConsumerB, `import type { SharedOrder } from "@/features/orders/application/use-cases/shared-contract.types.js";\nexport function summarizeSharedOrder(order: SharedOrder): number { return order.details.metadata.traceId.length; }\n`);
  write(sharedChildConsumer, `import type { SharedDetails } from "@/features/orders/application/use-cases/shared-contract.types.js";\nexport function readSharedDetails(details: SharedDetails): string { return details.metadata.traceId; }\n`);
  write(`${feature}/ui/components/read-unrelated-helper.ts`, `import type { UnrelatedHelper } from "@/features/orders/application/use-cases/shared-contract.types.js";\nexport function readUnrelatedHelper(value: UnrelatedHelper): string { return value.label; }\n`);
  write(sharedPublic, `export interface PublicOrderShape { readonly id: string; }\n`);
  write(sharedPublicConsumerA, `import type { PublicOrderShape } from "@/features/orders/application/use-cases/public-shape.js";\nexport function usePublicShape(value: PublicOrderShape): string { return value.id; }\n`);
  write(sharedPublicConsumerB, `import type { PublicOrderShape } from "@/features/orders/application/use-cases/public-shape.js";\nexport function formatPublicShape(value: PublicOrderShape): string { return value.id.toUpperCase(); }\n`);
  write(emptyDedicated, "// intentionally empty dedicated type module\n");
  write(privateOnlyDedicated, `interface PrivateOnlyContract { readonly hidden: true; }\n`);

  run(npm, ["run", "build"]);
  let result = lintChecks();
  expectRule(result, colocatedTypes, "TYPE-004", false,
    "a single concrete same-directory consumer exempts its exact foo.types companion from TYPE-004");
  expectRule(result, orphanTypes, "TYPE-003", true,
    "a matching basename without an import consumer does not exempt an exported member from TYPE-003");
  expectRule(result, singletonTypes, "TYPE-004", true,
    "a differently named, differently located singleton type remains subject to TYPE-004");
  expectRule(result, sharedTypes, "TYPE-004", true,
    "the unrelated singleton sibling in the dedicated file remains subject to TYPE-004");
  expectRule(result, sharedTypes, "TYPE-003", true,
    "a zero-external-consumer export remains subject to TYPE-003");
  expectRule(result, sharedPublic, "TYPE-001", true,
    "a non-dedicated shared public type retains TYPE-001 placement enforcement");
  assert.deepEqual(findings(result, sharedTypes, "TYPE-004").map(({ location }) => location.line), [7],
    "transitively reachable child declarations and private aliases remain with the shared root; only the unrelated singleton is TYPE-004");

  const dedicatedFileLint = lintEslint();
  expectRule(dedicatedFileLint, emptyDedicated, "TYPE-007", true,
    "an empty dedicated type module retains TYPE-007");
  expectRule(dedicatedFileLint, privateOnlyDedicated, "TYPE-007", true,
    "a private-only dedicated type module retains TYPE-007");

  const companionSourcePath = path.join(consumer, colocatedTypes);
  const consumerSourcePath = path.join(consumer, colocatedConsumer);
  const companionOriginal = fs.readFileSync(companionSourcePath, "utf8");
  const consumerOriginal = fs.readFileSync(consumerSourcePath, "utf8");
  try {
    fs.renameSync(companionSourcePath, `${companionSourcePath}.saved`);
    const renamedTypes = `${feature}/application/use-cases/order-contract.ts`;
    write(renamedTypes, companionOriginal);
    fs.writeFileSync(consumerSourcePath, consumerOriginal.replace("order-query.types.js", "order-contract.js"));
    result = lintChecks();
    expectRule(result, renamedTypes, "TYPE-004", true,
      "renaming the companion and updating its real import removes the exact-basename exemption");
  } finally {
    fs.rmSync(path.join(consumer, `${colocatedTypes}.saved`), { force: true });
    fs.rmSync(path.join(consumer, `${feature}/application/use-cases/order-contract.ts`), { force: true });
    fs.writeFileSync(consumerSourcePath, consumerOriginal);
    fs.writeFileSync(companionSourcePath, companionOriginal);
  }
  result = lintChecks();
  expectRule(result, colocatedTypes, "TYPE-004", false, "restoring the actual companion import restores its exemption");

  const disabledControl = { enabled: false, severity: "error", options: {}, exceptions: [] };
  const warningControl = { enabled: true, severity: "warning", options: {}, exceptions: [] };
  const exceptionControl = { enabled: true, severity: "error", options: {}, exceptions: [singletonTypes] };
  setRuleControl("TYPE-004", warningControl);
  result = lintChecks();
  assert.ok(findings(result, singletonTypes, "TYPE-004").some(({ severity }) => severity === "warning"),
    "TYPE-004 severity control changes the finding while keeping the rule active");
  setRuleControl("TYPE-004", disabledControl);
  result = lintChecks();
  expectRule(result, singletonTypes, "TYPE-004", false, "TYPE-004 enabled control suppresses findings independently");
  setRuleControl("TYPE-004", exceptionControl);
  result = lintChecks();
  expectRule(result, singletonTypes, "TYPE-004", false, "TYPE-004 path exception suppresses only the matching source finding");
  expectRule(result, sharedTypes, "TYPE-004", true, "TYPE-004 path exception leaves unrelated findings active");
  setRuleControl("TYPE-004", { enabled: true, severity: "error", options: {}, exceptions: [] });

  const runtimeSource = fs.readFileSync(companionSourcePath, "utf8");
  fs.writeFileSync(companionSourcePath, `${runtimeSource}\nexport enum OrderState { Ready = "ready" }\n`);
  const eslint = lintEslint();
  expectRule(eslint, colocatedTypes, "TYPE-002", true,
    "TYPE-002 independently rejects an enum runtime value inside an otherwise accepted companion file");
  fs.writeFileSync(companionSourcePath, runtimeSource);

  const typeRule = command(["inspect-rule", "TYPE-004"]);
  const typeRuleJson = JSON.stringify(typeRule);
  assert.ok(typeRuleJson.includes("TYPE-004"), "public rule inspection still exposes TYPE-004");
  assert.ok(typeRuleJson.includes("enabled") && typeRuleJson.includes("severity") && typeRuleJson.includes("exceptions"),
    "public rule inspection exposes the independent control categories");
  const typePathInspection = command(["inspect", colocatedTypes]);
  assert.equal(typePathInspection.ruleApplications.find(({ ruleId }) => ruleId === "TYPE-004")?.execution.status, "not-run");
  assert.equal(typePathInspection.coverage.rules.find(({ ruleId }) => ruleId === "TYPE-004")?.status, "not-run");

  passed = true;
  console.log("Installed type-locality acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
