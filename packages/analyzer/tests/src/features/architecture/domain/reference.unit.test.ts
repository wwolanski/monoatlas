import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("versioned architecture reference", () => {
  it("defaults new designs to the decision contract and rejects v1", () => {
    expect(createReferenceArchitecture().version).toBe(2);
    expect(normalizeArchitecture({}).version).toBe(2);
    expect(normalizeArchitecture({ layers: { ui: "ui" } }).layers.ui).toBe("ui");
    expect(() => normalizeArchitecture({ layers: { ui: "presentation" } })).toThrow(/layers\.ui is fixed to "ui"/);
    expect(() => normalizeArchitecture({ version: 1 })).toThrow(/architecture\.version.*2/);
  });
  it("covers reference rule links with real registered rules", () => {
    const codes = new Set(Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)));
    for (const node of createReferenceArchitecture().nodes) for (const code of node.rules) expect(codes.has(code), `${node.path}: ${code}`).toBe(true);
  });
  it.each([{}, { version: 2 as const, extensions: { "backend-integration": true }, decisions: { "api-contracts": "dto", "http-client": "feature" } }, { version: 2 as const, layers: { ui: "ui" as const } }])("has unique parented paths and preserves choices %j", (architecture) => {
    const { nodes } = createReferenceArchitecture({ architecture });
    const paths = new Set(nodes.map((node) => node.path));
    expect(paths.size).toBe(nodes.length);
    const parentPresence = nodes.filter(({ path }) => path.includes("/")).map(({ path }) =>
      paths.has(path.slice(0, path.lastIndexOf("/"))));
    expect(parentPresence.length).toBeGreaterThan(0);
    expect(parentPresence).toEqual(parentPresence.map(() => true));
  });
  it.each([{ version: 1 }, { version: 3 }, { profile: "other" }, { layers: { ui: "../app" } }, { layers: { ui: "domain" } }, { layers: { wrong: "value" } }, { apiStyle: "flat" }, { uiStyle: "split" }, { httpClient: "shared" }, { strict: true }])("rejects unsupported or ambiguous contract %j", (value) => {
    expect(() => normalizeArchitecture(value)).toThrow("architecture");
  });
  it("leaves existing repositories without an explicit profile", () => {
    expect(normalizeArchitecture()).toBeNull();
  });
  it("rejects scopes that could evade ownership", () => {
    expect(() => createReferenceArchitecture({ paths: { features: "elsewhere" } })).toThrow(/immediate child/);
    expect(() => createReferenceArchitecture({ paths: { source: "../src" } })).toThrow(/relative/);
    expect(() => createReferenceArchitecture({ paths: { packages: "src/packages" } })).toThrow(/outside/);
  });
});
