/*
 * @scenario-id monoatlas-analyzer-ui-external-reexports
 * @targets package:analyzer
 * @scenario traces UI imports through local re-exports
 * @flow Resolve imported calls → observe application bindings and unknown origins.
 * @expect Explicit external re-exports are ignored; uncertain local targets remain unknown.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { collectPortAdapterFacts } from "#src/features/repository/composition/operations/typescript.js";

let root: string;
afterEach(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });

it("distinguishes explicit external origins from unresolved UI application calls", () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-reexports-"));
  const write = (file: string, source: string) => {
    const absolute = path.join(root, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, source);
    return absolute;
  };
  write("tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@local/*": ["src/*"] } } }));
  const base = "src/features/orders";
  const files = [
    write(`${base}/application/service.ts`, "export function loadOrder() {}"),
    write("src/facade.ts", `export { useTranslation as translate } from "external-package";
      import { useOther as imported } from "external-package"; export { imported as other };`),
    write("src/cycle-a.ts", 'export { cyclic } from "./cycle-b.js";'),
    write("src/cycle-b.ts", 'export { cyclic } from "./cycle-a.js";'),
    write("src/ambiguous.ts", 'export * from "./one.js"; export * from "./two.js";'),
    write("src/one.ts", "export function ambiguous() {}"),
    write("src/two.ts", "export function ambiguous() {}"),
    write("src/wildcard.ts", 'export * from "external-package";'),
    write(`${base}/ui/view.ts`, `
      import { useTranslation as direct } from "external-package";
      import { translate as aliased, other } from "@local/facade.js";
      import { loadOrder } from "../application/service.js";
      import { absentFile } from "./missing.js";
      import { absentExport } from "@local/one.js";
      import { cyclic } from "@local/cycle-a.js";
      import { ambiguous } from "@local/ambiguous.js";
      import { wildcard } from "@local/wildcard.js";
      export function View() {
        direct(); aliased(); other(); loadOrder(); absentFile(); absentExport(); cyclic(); ambiguous(); wildcard();
      }
    `),
  ];
  const graph = collectPortAdapterFacts({ root, settings: { root, alias: "@", paths: { source: "src", features: "src/features" } },
    references: [{ nodes: [
      { nodeId: "feature.application", owner: "orders", path: `${base}/application`, role: "application", kind: "directory" },
      { nodeId: "feature.ui", owner: "orders", path: `${base}/ui`, role: "ui", kind: "directory" },
    ] }], files });
  expect(graph.relations.filter((relation) => relation.kind === "binding")).toEqual([
    expect.objectContaining({ target: expect.stringContaining("#loadOrder"), provenance: "direct-ui-application-call" }),
  ]);
  const unknown = graph.unknown.filter((entry) => entry.reason === "unresolved-ui-application-binding");
  expect(unknown).toHaveLength(5);
  expect(unknown.map((entry) => entry.reasonDetail)).toEqual(expect.arrayContaining([
    "unresolved-or-ambiguous-module", "missing-export", "cyclic-reexport", "ambiguous-reexport", "unresolved-wildcard-reexport",
  ]));
});
