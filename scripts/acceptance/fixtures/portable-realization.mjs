import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { runNode } from "./installed-seed.mjs";
import { nativeTypeScriptDevDependencies } from "./typescript.mjs";

/** Prove that portable UI and React requirements observe only the selected source roles. */
export async function verifyPortableRealization({ installer, install }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-portable-consumer-"));
  const cli = path.join(installer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const { materializeRepositoryConfig, createPortableArchitecture, packageLayerDefaults } = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/architecture");
  const write = (relative, source) => {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  };
  const json = (relative, value) => write(relative, `${JSON.stringify(value, null, 2)}\n`);
  const config = materializeRepositoryConfig();
  const moduleNames = ["view", "source"];
  config.workspaces = Object.fromEntries(moduleNames.map((id) => [id, { root: `packages/${id}`, manifest: `packages/${id}/package.json` }]));
  config.applications = {};
  config.unmanaged = {};
  config.packages = Object.fromEntries(moduleNames.map((id) => [id, {
    workspaceId: id, name: `@example/${id}`, capabilities: ["browser"],
    policy: { enabled: true, layout: "flat", layers: packageLayerDefaults(false), sourceEntrypoints: [], enforcePublicImports: true, allowedDependencies: null },
  }]));
  Object.assign(config.packages.view.policy, { layout: "feature-layered", layers: packageLayerDefaults(true),
    features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, portable: createPortableArchitecture({ ui: true, react: true }) } } });
  config.packages.source.policy.portable = createPortableArchitecture({ react: true }, {}, ["browser", "widgets"]);
  config.tooling.typescript.projects = [".monoatlas/tsconfig.json", ...moduleNames.map((id) => `packages/${id}/tsconfig.json`)];
  config.tooling.typescript.lintProject = null;
  config.tooling.tools.typecheck.enabled = false;
  config.tooling.tools.knip.enabled = false;
  const check = () => {
    const report = command(["check", "--checks-only"], [0, 1]);
    assert.deepEqual(report.errors, []);
    return report;
  };
  const command = (args, statuses = [0]) => JSON.parse(runNode([cli, ...args, "--format", "json", "--full"], root, statuses));
  const observed = (report, rule, owner) => report.execution.records.find(({ ruleId, owner: applied }) => ruleId === rule && applied?.packageId === owner);
  const problems = (report, rule) => report.diagnostics.filter(({ ruleId }) => ruleId === rule).map(({ location }) => location.file);
  const role = "packages/view/src/features/orders/ui";
  const jsx = "export function Panel() { return <article />; }\n";
  try {
    json(".monoatlas/config.yaml", config);
    json("package.json", { name: "portable-realization-consumer", private: true, type: "module", workspaces: ["packages/*"],
      devDependencies: nativeTypeScriptDevDependencies });
    json(".monoatlas/tsconfig.json", { files: ["./anchor.ts"] });
    write(".monoatlas/anchor.ts", "export {};\n");
    for (const id of moduleNames) {
      json(`packages/${id}/package.json`, { name: `@example/${id}`, private: true, type: "module" });
      json(`packages/${id}/tsconfig.json`, { compilerOptions: { noEmit: true, jsx: "react-jsx", module: "NodeNext", moduleResolution: "NodeNext", types: [] }, include: ["**/*.ts", "**/*.tsx"] });
    }
    write(`${role}/contracts.ts`, "export type Presentation = { value: string };\n");
    write("packages/source/src/Outside.tsx", jsx);
    install(root);
    const missing = check();
    assert.deepEqual(problems(missing, "STRUCTURE-015"), [role]);
    assert.deepEqual(problems(missing, "REACT-043"), ["packages/source/browser"]);
    const inspected = command(["inspect", `${role}/Panel.tsx`]);
    assert.ok(inspected.ruleApplications.some(({ ruleId, id, execution }) => ruleId === "STRUCTURE-015" &&
      id === observed(missing, ruleId, "view")?.ruleApplicationId && execution.status === "not-run"));

    write(`${role}/Panel.tsx`, "export function Panel() { return 'plain view'; }\n");
    write("packages/source/widgets/Panel.tsx", jsx);
    const onlyReact = check();
    assert.deepEqual(problems(onlyReact, "STRUCTURE-015"), []);
    assert.deepEqual(problems(onlyReact, "REACT-043"), [role]);
    config.tooling.rules["REACT-043"] = { enabled: true, severity: "error", options: {}, exceptions: [role] };
    json(".monoatlas/config.yaml", config);
    assert.equal(observed(check(), "REACT-043", "view")?.status, "excepted");

    config.tooling.rules["REACT-043"].exceptions = [];
    json(".monoatlas/config.yaml", config);
    write(`${role}/Panel.tsx`, jsx);
    const repaired = check();
    assert.deepEqual(problems(repaired, "STRUCTURE-015"), []);
    assert.deepEqual(problems(repaired, "REACT-043"), []);
    for (const id of moduleNames) assert.equal(observed(repaired, "REACT-043", id)?.evidence.assessment.outcome, "satisfied");
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
}
