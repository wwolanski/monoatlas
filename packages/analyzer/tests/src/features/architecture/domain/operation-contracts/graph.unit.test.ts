import { describe, expect, it } from "vitest";

import { graphEntrySchemas, evaluateGraph } from "#src/features/architecture/domain/operation-contracts/graph.js";

describe("operation-contract graph evaluation", () => {
  it("declares closed, required entry contracts and allows an empty tooling-entrypoint allowlist", () => {
    expect(graphEntrySchemas["BOUNDARY-067"]).toMatchObject({
      additionalProperties: false,
      required: ["file", "host"],
      properties: { host: { enum: ["browser", "node"] } },
    });
    expect(graphEntrySchemas["BOUNDARY-069"]).toMatchObject({
      additionalProperties: false,
      required: ["file", "applicationRoot", "applicationEntrypoints"],
      properties: { applicationEntrypoints: { type: "array", uniqueItems: true } },
    });
  });

  it("reports the shortest style path with the entrypoint import location and keeps unrelated gaps unknown", () => {
    const entry = { file: "apps/web/src/submission-queries.ts", host: "browser" };
    const chain = [
      { from: entry.file, target: "apps/web/src/admin-ui/index.ts", specifier: "./admin-ui/index.js", line: 4, column: 1, hasValueExports: true },
      { from: "apps/web/src/admin-ui/index.ts", target: "apps/web/src/submission-skeletons.css", specifier: "../submission-skeletons.css", line: 1, column: 1 },
    ];
    const issues = evaluateGraph("BOUNDARY-067", entry, {
      host: "browser",
      stylesheet: { stylesheet: "apps/web/src/submission-skeletons.css", chain },
      unknowns: [{ reason: "A deferred dynamic import has no static reachability proof.", evidence: { file: entry.file, line: 7 } }],
    });

    expect(issues[0]).toEqual({
      values: {
        entry: entry.file,
        stylesheet: "apps/web/src/submission-skeletons.css",
        via: "apps/web/src/admin-ui/index.ts",
      },
      line: 4,
      column: 1,
      evidence: { host: "browser", chain, firstMixedExport: entry.file },
    });
    expect(issues[1]).toEqual({ unknown: "A deferred dynamic import has no static reachability proof.", evidence: { file: entry.file, line: 7 } });
  });

  it("reports each first private app import through the tool's first import location", () => {
    const entry = {
      file: "scripts/generate-maps.js",
      applicationRoot: "apps/web",
      applicationEntrypoints: [],
    };
    const chain = [{
      from: entry.file,
      target: "apps/web/src/maps/ui/model.js",
      specifier: "../apps/web/src/maps/ui/model.js",
      line: 9,
      column: 1,
    }];

    expect(evaluateGraph("BOUNDARY-069", entry, {
      privateImports: [{ target: chain[0].target, chain }],
    })).toEqual([{
      values: { tool: entry.file, target: chain[0].target },
      line: 9,
      column: 1,
      evidence: { applicationRoot: "apps/web", chain },
    }]);
  });

  it("passes clean facts and unknown rule IDs", () => {
    expect(evaluateGraph("BOUNDARY-067", { file: "src/entry.ts", host: "node" }, { stylesheet: null })).toEqual([]);
    expect(evaluateGraph("BOUNDARY-069", { file: "scripts/tool.js", applicationRoot: "apps/web", applicationEntrypoints: [] }, {})).toEqual([]);
    expect(evaluateGraph("BOUNDARY-999", {}, {})).toEqual([]);
  });
});
