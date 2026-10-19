import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkReferenceStructure } from "@/providers/reference-structure.js";

const roots = [];
const architecture = {
  profile: "feature-layered",
  version: 2,
};

function createRoot({ features = ["orders"], entrypoint = "index.ts" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-reference-structure-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/shared"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/features"), { recursive: true });
  for (const feature of features) {
    const featureRoot = path.join(root, "src/features", feature);
    fs.mkdirSync(featureRoot, { recursive: true });
    if (entrypoint) fs.writeFileSync(path.join(featureRoot, entrypoint), "export {};\n");
  }
  return root;
}

function check(root, config = {}) {
  return checkReferenceStructure({
    root,
    architecture,
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    ...config,
  });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("STRUCTURE-002 reference structure provider", () => {
  it("skips repositories without an architecture profile", () => {
    expect(checkReferenceStructure({ root: "/missing/repo", architecture: null })).toEqual([]);
  });

  it("requires only the source, app, shared, and feature roots, not the example app entry file", () => {
    const root = createRoot();
    expect(check(root)).toEqual([]);

    fs.rmSync(path.join(root, "src/shared"), { recursive: true });
    const diagnostics = check(root);
    expect(diagnostics).toMatchObject([
      {
        ruleId: "STRUCTURE-002",
        severity: "error",
        certainty: "deterministic",
        location: { file: "src/shared" },
      },
    ]);
    expect(diagnostics[0].message).toMatch(/Required architecture folder "src\/shared" is missing/);
  });

  it("rejects unknown folders at the feature root with actionable ownership guidance", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src/features/orders/hooks"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/hooks/use-orders.ts"), "export {};\n");

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "STRUCTURE-002",
      location: { file: "src/features/orders/hooks" },
      evidence: { ownerRole: "feature", declaredChildren: expect.arrayContaining(["application", "domain", "infrastructure", "ui"]) },
    });
    expect(diagnostics[0].message).toContain('Feature "orders"');
    expect(diagnostics[0].message).toContain("Place its production code in the existing layer that owns its responsibility");
  });

  it("does not suggest exporting feature-private code to resolve a placement error", () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "src/features/orders/internal.ts"), "export {};\n");

    const diagnostic = check(root)[0];
    expect(diagnostic.location.file).toBe("src/features/orders/internal.ts");
    expect(diagnostic.message).toContain("Put it in the layer that owns its responsibility");
    expect(diagnostic.message).not.toContain("entrypoint");
    expect(diagnostic.message).not.toContain("export");
  });

  it("rejects unrecognized production code in a closed layer and permits it in open layers", () => {
    const root = createRoot();
    const application = path.join(root, "src/features/orders/application");
    fs.mkdirSync(path.join(application, "utils"), { recursive: true });
    fs.writeFileSync(path.join(application, "utils/helpers.ts"), "export {};\n");
    fs.mkdirSync(path.join(root, "src/features/orders/domain/policies"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/domain/policies/rules.ts"), "export {};\n");

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location.file).toBe("src/features/orders/application/utils");
    expect(diagnostics[0].message).toContain("closed architectural boundary");
  });

  it("allows app-owned entry files and keeps test-only roots classified", () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "src/app/router.ts"), "export {};");
    fs.mkdirSync(path.join(root, "src/features/orders/application"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/application/command.ts"), "export {};");
    fs.mkdirSync(path.join(root, "src/features/__tests__"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/__tests__/routes.test.ts"), "it('works', () => {});");

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location.file).toBe("src/features/orders/application/command.ts");
    expect(diagnostics[0].message).toContain("closed architectural boundary");
  });

  it("reports a missing nested source root even when its parent directory is absent", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-reference-nested-source-"));
    roots.push(root);

    const diagnostics = checkReferenceStructure({
      root,
      architecture,
      paths: { source: "client/src", features: "client/src/features", packages: null, tests: null },
    });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location.file).toBe("client/src");
    expect(diagnostics[0].message).toContain('Required architecture folder "client/src" is missing');
  });

  it("rejects executable JS and TS under assets while allowing styles and media", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src/assets/icons"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/assets/icons/theme.css"), ":root {}\n");
    fs.writeFileSync(path.join(root, "src/assets/icons/mark.svg"), "<svg></svg>\n");
    fs.writeFileSync(path.join(root, "src/assets/icons/loader.ts"), "export {};");

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location.file).toBe("src/assets/icons/loader.ts");
    expect(diagnostics[0].message).toContain("inside the static assets tree");
  });

  it("accepts a configured ARCH-007 entrypoint without requiring index.ts", () => {
    const root = createRoot({ entrypoint: "feature.ts" });
    const diagnostics = check(root, {
      rules: { "ARCH-007": { options: { entrypoints: ["feature.ts"] } } },
    });

    expect(diagnostics).toEqual([]);
  });

  it("requires a public entrypoint for every actual feature", () => {
    const root = createRoot({ features: ["orders", "billing"] });
    fs.rmSync(path.join(root, "src/features/billing/index.ts"));

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location.file).toBe("src/features/billing");
    expect(diagnostics[0].message).toContain("Feature \"billing\" has no public entrypoint");
  });

  it("honors API, UI, HTTP and custom layer choices from the model", () => {
    const root = createRoot();
    const feature = path.join(root, "src/features/orders");
    fs.mkdirSync(path.join(feature, "core"));
    fs.mkdirSync(path.join(feature, "application"));
    fs.mkdirSync(path.join(feature, "infrastructure/api/read"), { recursive: true });
    fs.mkdirSync(path.join(feature, "infrastructure/api/dto"), { recursive: true });
    fs.mkdirSync(path.join(feature, "infrastructure/api/mappers"), { recursive: true });
    fs.mkdirSync(path.join(feature, "infrastructure/storage"), { recursive: true });
    fs.mkdirSync(path.join(feature, "infrastructure/http"), { recursive: true });
    fs.mkdirSync(path.join(feature, "ui/components"), { recursive: true });
    fs.mkdirSync(path.join(feature, "ui/logic"), { recursive: true });
    fs.mkdirSync(path.join(feature, "composition"));
    fs.writeFileSync(path.join(feature, "core/rules.ts"), "export {};\n");

    const diagnostics = check(root, {
      architecture: {
        ...architecture,
        extensions: { "backend-integration": true, "ui-logic": true },
        decisions: { "api-operations": "read-write", "api-contracts": "dto", "http-client": "feature", "ui-logic": "directory" },
        layers: { domain: "core" },
      },
    });

    expect(diagnostics.map(({ location }) => location.file)).toEqual([
      "src/features/orders/infrastructure/api/write",
    ]);

    const defaultUiRoot = createRoot();
    fs.mkdirSync(path.join(defaultUiRoot, "src/features/orders/ui/components"), { recursive: true });
    expect(check(defaultUiRoot, { architecture: { ...architecture, extensions: { "ui-logic": true } } })).toEqual([]);
  });

  it("does not require every optional layer directory", () => {
    const root = createRoot();
    expect(check(root)).toEqual([]);
  });

  it("exempts tests classified by existing patterns but still reports symlinks in test trees", () => {
    const root = createRoot();
    const feature = path.join(root, "src/features/orders");
    fs.mkdirSync(path.join(feature, "application/tests"), { recursive: true });
    fs.writeFileSync(path.join(feature, "application/tests/use-case.test.ts"), "it('works', () => {});\n");

    expect(check(root)).toEqual([]);

    const outside = path.join(root, "outside.ts");
    fs.writeFileSync(outside, "export {};\n");
    fs.symlinkSync(outside, path.join(feature, "application/tests/linked.ts"));
    expect(check(root).map(({ location }) => location.file)).toContain(
      "src/features/orders/application/tests/linked.ts",
    );
  });

  it("reports symlinks without following them, unless their paths are ignored", () => {
    const root = createRoot();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-reference-outside-"));
    roots.push(outside);
    fs.writeFileSync(path.join(outside, "hooks.ts"), "export {};\n");
    fs.mkdirSync(path.join(root, "src/features/orders/domain"), { recursive: true });
    fs.symlinkSync(outside, path.join(root, "src/features/orders/domain/linked"));

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      location: { file: "src/features/orders/domain/linked" },
      evidence: { kind: "symbolic-link" },
    });

    expect(check(root, { ignores: ["src/features/orders/domain/linked"] })).toEqual([]);
  });

  it("honors per-path rule exceptions, ignore globs, severity, and disabling", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src/features/orders/hooks"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/hooks/use-orders.ts"), "export {};\n");

    expect(check(root, {
      rules: { "STRUCTURE-002": { severity: "warning", exceptions: ["src/features/orders/hooks"] } },
    })).toEqual([]);
    expect(check(root, { ignores: ["src/features/orders/hooks/**"] })).toEqual([]);
    expect(check(root, { rules: { "STRUCTURE-002": false } })).toEqual([]);
    expect(check(root, { rules: { "STRUCTURE-002": { severity: "warning" } } })[0].severity)
      .toBe("warning");
  });

  it("rejects unsupported feature directory names and non-code notes remain allowed", () => {
    const root = createRoot({ features: ["2-orders"] });
    fs.writeFileSync(path.join(root, "src/features/2-orders/README.md"), "Feature notes.\n");

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain("cannot be represented by the configured reference profile");
  });
});
