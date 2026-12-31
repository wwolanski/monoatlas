/*
 * @scenario-id monoatlas-analyzer-providers-reference-structure
 * @targets package:analyzer
 * @scenario reports a missing base bootstrap independently of starter preferences
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: reports a missing base bootstrap independently of starter preferences
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { checkReferenceStructure } from "#src/features/analysis/composition/operations/reference-structure.js";
import type * as ReferenceDomain from "#src/features/architecture/domain/reference.js";

const roots: string[] = [];
const architecture = {
  profile: "feature-layered",
  version: 2,
} as const;

function createRoot({ features = ["orders"], entrypoint = "index.ts" }: { features?: string[]; entrypoint?: string | null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-reference-structure-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/app/main.ts"), 'import "../shared/ui/styles/globals.css";\n');
  fs.mkdirSync(path.join(root, "src/shared/ui/styles"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/shared/ui/styles/globals.css"), "/* Global document styles. */\n");
  fs.mkdirSync(path.join(root, "src/features"), { recursive: true });
  for (const feature of features) {
    const featureRoot = path.join(root, "src/features", feature);
    fs.mkdirSync(featureRoot, { recursive: true });
    if (entrypoint) {
      const target = path.join(featureRoot, entrypoint);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "export {};\n");
    }
  }
  return root;
}

function check(root: string, config = {}) {
  return checkReferenceStructure({
    root,
    architecture,
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    ...config,
  });
}

async function checkWithFeatureFileNode(root: string, requiredPath: string, config = {}, nodeOverrides = {}, contributionFeature = "orders") {
  vi.resetModules();
  vi.doMock("#src/features/architecture/domain/reference.js", async (importOriginal) => {
    const original = await importOriginal<typeof ReferenceDomain>();
    return {
      ...original,
      createReferenceArchitecture(options: NonNullable<Parameters<typeof original.createReferenceArchitecture>[0]>) {
        const reference = original.createReferenceArchitecture(options);
        if (options.featureName !== contributionFeature) return reference;
        return {
          ...reference,
          nodes: [...reference.nodes, {
            path: requiredPath,
            kind: "file",
            role: "public-api",
            module: "domain",
            description: "A required contract file for this provider test.",
            open: false,
            allowFiles: false,
            presence: "required",
            required: true,
            requirement: "exact",
            rules: ["STRUCTURE-004"],
            coverage: "enforced",
            provenance: [{ kind: "decision", id: "test-required-file", scope: "feature", owner: "orders", source: "configuration" }],
            policyIds: ["test-file-policy"],
            ...nodeOverrides,
          }],
        };
      },
    };
  });

  try {
    const { checkReferenceStructure: run } = await import("#src/features/analysis/composition/operations/reference-structure.js");
    let evidence: { paths: string[]; coverage: string } | undefined;
    const diagnostics = run({
      root,
      architecture,
      paths: { source: "src", features: "src/features", packages: null, tests: null },
      ...config,
    }, { onEvidence: (value) => { evidence = value; } });
    if (!evidence) throw new Error("Missing reference structure evidence");
    return { diagnostics, evidence };
  } finally {
    vi.doUnmock("#src/features/architecture/domain/reference.js");
    vi.resetModules();
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("atomic reference structure providers", () => {
  it("audits exact optional starter templates even when the file node is closed", async () => {
    const root = createRoot();
    const starter = "src/features/orders/application/routes.ts";
    const contents = "/**\n * Assemble application routes from feature public APIs here.\n * Add router-specific code only when the routing integration is selected.\n */\n";
    fs.mkdirSync(path.dirname(path.join(root, starter)), { recursive: true });
    fs.writeFileSync(path.join(root, starter), contents);
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["config", "user.email", "acceptance@example.invalid"], { cwd: root });
    execFileSync("git", ["config", "user.name", "MonoAtlas acceptance"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "tracked starter"], { cwd: root });

    const { diagnostics } = await checkWithFeatureFileNode(root, starter, { rules: { "DEAD-006": true } }, {
      role: "application",
      description: "Assemble application routes from feature public APIs here.",
      open: false,
      presence: "optional",
      required: false,
      contentKind: "starter",
      templateId: "seed.starter.app-routes",
      templateVersion: 1,
    });

    expect(diagnostics).toContainEqual(expect.objectContaining({ ruleId: "DEAD-006", location: { file: starter },
      evidence: expect.objectContaining({ templateId: "seed.starter.app-routes", templateVersion: 1, exactContent: true }) }));
  });

  it("uses repository selection by default for discovered feature directories", () => {
    const root = createRoot({ features: ["bad.name"] });
    fs.writeFileSync(path.join(root, ".gitignore"), "src/features/bad.name/\n");
    expect(check(root, { respectGitignore: false }).some(({ location }) => location?.file === "src/features/bad.name")).toBe(true);
    expect(check(root).some(({ location }) => location?.file === "src/features/bad.name")).toBe(false);
  });
  it("reports a missing base bootstrap independently of starter preferences", () => {
    const root = createRoot();
    fs.rmSync(path.join(root, "src/app/main.ts"));
    const diagnostics = check(root, { scaffolding: { selection: { starters: false, excluded: [], examples: [] } } });
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ location: { file: "src/app/main.ts" }, evidence: { expected: "file" } });
  });

  it("accepts a JSX application bootstrap as the same required base responsibility", () => {
    const root = createRoot();
    fs.renameSync(path.join(root, "src/app/main.ts"), path.join(root, "src/app/main.tsx"));
    expect(check(root)).toEqual([]);
  });

  it("activates shared transport base requirements from an individual feature", () => {
    const root = createRoot();
    for (const directory of ["infrastructure/api", "composition"]) fs.mkdirSync(path.join(root, "src/features/orders", directory), { recursive: true });
    const config = { architecture: { ...architecture, features: { orders: { extensions: { "backend-integration": true } } } } };
    expect(check(root, config).map((entry) => entry.location?.file)).toContain("src/shared/http");
    fs.mkdirSync(path.join(root, "src/shared/http"));
    expect(check(root, config).map((entry) => entry.location?.file)).toContain("src/shared/http/client.ts");
    fs.writeFileSync(path.join(root, "src/shared/http/client.ts"), "// Configure transport.\n");
    expect(check(root, config)).toEqual([]);
  });
  it("skips repositories without an architecture profile", () => {
    expect(checkReferenceStructure({ root: "/missing/repo", architecture: null })).toEqual([]);
  });

  it("requires the source, app, shared, feature roots and the base app entry file", () => {
    const root = createRoot();
    expect(check(root)).toEqual([]);

    fs.rmSync(path.join(root, "src/shared"), { recursive: true });
    const diagnostics = check(root);
    expect(diagnostics).toMatchObject([
      {
        ruleId: "STRUCTURE-004",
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
      ruleId: "STRUCTURE-006",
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
    expect(diagnostic.location?.file).toBe("src/features/orders/internal.ts");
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
    expect(diagnostics[0].location?.file).toBe("src/features/orders/application/utils");
    expect(diagnostics[0].message).toContain("closed architectural boundary");
  });

  it("B09 reports a reserved inactive port boundary once and preserves independent storage and link checks", () => {
    const root = createRoot();
    const ports = "src/features/orders/application/ports";
    const storage = "src/features/orders/infrastructure/storage";
    fs.mkdirSync(path.join(root, ports), { recursive: true });
    fs.mkdirSync(path.join(root, storage), { recursive: true });
    fs.writeFileSync(path.join(root, storage, "inventory.ts"), "export const inventory = [];");
    const reserved = () => check(root).map(({ ruleId, location }) => [ruleId, location?.file]);
    expect(reserved()).toEqual([["STRUCTURE-006", ports]]);
    fs.writeFileSync(path.join(root, ports, ".gitkeep"), "");
    expect(reserved()).toEqual([["STRUCTURE-006", ports]]);
    fs.writeFileSync(path.join(root, ports, "fulfill-port.ts"), "export interface Fulfill { run(): void }");
    expect(reserved()).toEqual([["STRUCTURE-006", ports]]);
    expect(check(root, { ignores: [ports, `${ports}/**`] })).toEqual([]);
    fs.rmSync(path.join(root, ports), { recursive: true });
    fs.symlinkSync(path.join(root, storage), path.join(root, ports), "dir");
    expect(reserved()).toEqual([["STRUCTURE-003", ports]]);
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
    expect(diagnostics[0].location?.file).toBe("src/features/orders/application/command.ts");
    expect(diagnostics[0].message).toContain("closed architectural boundary");
  });

  it("reports a missing nested source root even when its parent directory is absent", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-reference-nested-source-"));
    roots.push(root);

    const diagnostics = checkReferenceStructure({
      root,
      architecture,
      paths: { source: "client/src", features: "client/src/features", packages: null, tests: null },
    });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location?.file).toBe("client/src");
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
    expect(diagnostics[0].location?.file).toBe("src/assets/icons/loader.ts");
    expect(diagnostics[0].message).toContain("inside the static assets tree");
  });

  it("accepts a configured BOUNDARY-007 entrypoint without requiring index.ts", () => {
    const root = createRoot({ entrypoint: "feature.ts" });
    const diagnostics = check(root, {
      rules: { "BOUNDARY-007": { options: { entrypoints: ["feature.ts"] } } },
    });

    expect(diagnostics).toEqual([]);
  });

  it.each(["index.tsx", "public.ts", "api/index.ts"])(
    "accepts %s as one of the configured BOUNDARY-007 public entrypoints",
    (entrypoint) => {
      const root = createRoot({ entrypoint: null });
      const target = path.join(root, "src/features/orders", entrypoint);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "export {};\n");

      const result = check(root, {
        rules: { "BOUNDARY-007": { options: { entrypoints: [entrypoint, "alternate.ts"] } } },
      });

      expect(result).toEqual([]);
    },
  );

  it("requires a public entrypoint for every actual feature", () => {
    const root = createRoot({ features: ["orders", "billing"] });
    fs.rmSync(path.join(root, "src/features/billing/index.ts"));

    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location?.file).toBe("src/features/billing/index.ts");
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
    fs.mkdirSync(path.join(feature, "ui/hooks"), { recursive: true });
    fs.mkdirSync(path.join(feature, "composition"));
    fs.writeFileSync(path.join(feature, "core/rules.ts"), "export {};\n");

    const diagnostics = check(root, {
      architecture: {
        ...architecture,
        extensions: { "backend-integration": true },
        decisions: { "api-operations": "read-write", "api-contracts": "dto", "http-client": "feature", "ui-hooks": "directory" },
        layers: { domain: "core" },
      },
    });

    expect(diagnostics.map(({ location }) => location?.file)).toEqual([
      "src/features/orders/infrastructure/http/client.ts",
    ]);

    const defaultUiRoot = createRoot();
    fs.mkdirSync(path.join(defaultUiRoot, "src/features/orders/ui/components"), { recursive: true });
    expect(check(defaultUiRoot, { architecture })).toEqual([]);
  });

  it("does not require every optional layer directory", () => {
    const root = createRoot();
    expect(check(root)).toEqual([]);
  });

  it("checks exact required files beneath real open parents and reports a wrong kind once", async () => {
    const root = createRoot();
    const parent = path.join(root, "src/features/orders/domain");
    const required = "src/features/orders/domain/model.ts";
    fs.mkdirSync(parent, { recursive: true });

    const missing = await checkWithFeatureFileNode(root, required);
    expect(missing.diagnostics).toHaveLength(1);
    expect(missing.diagnostics[0]).toMatchObject({
      location: { file: required },
      evidence: {
        expected: "file",
        role: "public-api",
        provenance: expect.arrayContaining([expect.objectContaining({ id: "test-required-file" })]),
        policyIds: ["test-file-policy"],
      },
    });
    expect(missing.diagnostics[0].message).toContain(`Required architecture file "${required}" is missing`);
    expect(missing.evidence.paths).toContain(required);

    fs.writeFileSync(path.join(root, required), "export {};\n");
    const present = await checkWithFeatureFileNode(root, required);
    expect(present.diagnostics).toEqual([]);
    expect(present.evidence.paths).toContain(required);

    fs.rmSync(path.join(root, required));
    fs.mkdirSync(path.join(root, required));
    const wrongKind = await checkWithFeatureFileNode(root, required);
    expect(wrongKind.diagnostics).toHaveLength(1);
    expect(wrongKind.diagnostics[0]).toMatchObject({
      location: { file: required },
      evidence: { expected: "file", actual: "directory" },
    });
    expect(wrongKind.diagnostics[0].message).toContain("exists as a directory");
  });

  it("does not activate exact required files below absent optional parents or illustrative file nodes", async () => {
    const root = createRoot();
    const required = "src/features/orders/application/state/model.ts";
    const result = await checkWithFeatureFileNode(root, required);

    expect(result.diagnostics).toEqual([]);
    expect(result.evidence.paths).not.toContain(required);
    expect(check(root)).toEqual([]);

    const domain = path.join(root, "src/features/orders/domain");
    const illustrative = "src/features/orders/domain/example.ts";
    fs.mkdirSync(domain, { recursive: true });
    fs.mkdirSync(path.join(root, illustrative));
    const example = await checkWithFeatureFileNode(root, illustrative, {}, {
      presence: "illustrative",
      required: false,
    });
    expect(example.diagnostics).toEqual([]);
    expect(example.evidence.paths).not.toContain(illustrative);
  });

  it("checks an exact required file at the repository root", async () => {
    const root = createRoot();
    const required = "repo-config.ts";
    const missing = await checkWithFeatureFileNode(root, required, {}, {}, "reference");
    expect(missing.diagnostics).toHaveLength(1);
    expect(missing.diagnostics[0].location?.file).toBe(required);
    expect(missing.evidence.paths).toContain(required);

    fs.writeFileSync(path.join(root, required), "export {};\n");
    const present = await checkWithFeatureFileNode(root, required, {}, {}, "reference");
    expect(present.diagnostics).toEqual([]);
    expect(present.evidence.paths).toContain(required);
  });

  it("honors ignores and exceptions for required files and reports symlink kind independently", async () => {
    const root = createRoot();
    const required = "src/features/orders/domain/model.ts";
    fs.mkdirSync(path.dirname(path.join(root, required)), { recursive: true });

    const ignoredFile = await checkWithFeatureFileNode(root, required, { ignores: [required] });
    expect(ignoredFile.diagnostics).toEqual([]);
    expect(ignoredFile.evidence.paths).not.toContain(required);

    const exceptedFile = await checkWithFeatureFileNode(root, required, {
      rules: { "STRUCTURE-004": { exceptions: [required] } },
    });
    expect(exceptedFile.diagnostics).toEqual([]);
    expect(exceptedFile.evidence.paths).not.toContain(required);

    const outside = path.join(root, "outside.ts");
    fs.writeFileSync(outside, "export {};\n");
    fs.symlinkSync(outside, path.join(root, required));
    const symlink = await checkWithFeatureFileNode(root, required);
    expect(symlink.diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual([
      "STRUCTURE-003",
      "STRUCTURE-004",
    ]);
    expect(symlink.diagnostics.find(({ ruleId }) => ruleId === "STRUCTURE-003")).toMatchObject({
      location: { file: required },
      evidence: { kind: "symbolic-link" },
    });
    expect(symlink.diagnostics.find(({ ruleId }) => ruleId === "STRUCTURE-004")).toMatchObject({
      location: { file: required },
      evidence: { expected: "file", actual: "symlink" },
    });
    expect(symlink.evidence.paths).toContain(required);
  });

  it("keeps required symlink findings independently controllable by ID and severity", async () => {
    const root = createRoot();
    const required = "src/features/orders/domain/model.ts";
    fs.mkdirSync(path.dirname(path.join(root, required)), { recursive: true });
    const outside = path.join(root, "outside.ts");
    fs.writeFileSync(outside, "export {};\n");
    fs.symlinkSync(outside, path.join(root, required));

    const withoutSymlinkRule = await checkWithFeatureFileNode(root, required, {
      rules: { "STRUCTURE-003": false },
    });
    expect(withoutSymlinkRule.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["STRUCTURE-004"]);

    const withoutKindRule = await checkWithFeatureFileNode(root, required, {
      rules: { "STRUCTURE-004": false },
    });
    expect(withoutKindRule.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["STRUCTURE-003"]);

    const exceptSymlinkRule = await checkWithFeatureFileNode(root, required, {
      rules: { "STRUCTURE-003": { exceptions: [required] } },
    });
    expect(exceptSymlinkRule.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["STRUCTURE-004"]);

    const exceptKindRule = await checkWithFeatureFileNode(root, required, {
      rules: { "STRUCTURE-004": { exceptions: [required] } },
    });
    expect(exceptKindRule.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["STRUCTURE-003"]);

    const differentSeverities = await checkWithFeatureFileNode(root, required, {
      rules: {
        "STRUCTURE-003": { severity: "warning" },
        "STRUCTURE-004": { severity: "info" },
      },
    });
    expect(differentSeverities.diagnostics).toMatchObject([
      { ruleId: "STRUCTURE-003", severity: "warning" },
      { ruleId: "STRUCTURE-004", severity: "info" },
    ]);
  });

  it("checks a required directory symlink but does not inspect children below a symlinked parent", async () => {
    const root = createRoot();
    const outside = path.join(root, "outside");
    fs.mkdirSync(outside);
    fs.rmSync(path.join(root, "src/shared"), { recursive: true });
    fs.symlinkSync(outside, path.join(root, "src/shared"));

    const directory = check(root);
    expect(directory.map(({ ruleId, location }) => ({ ruleId, file: location?.file }))).toEqual([
      { ruleId: "STRUCTURE-003", file: "src/shared" },
      { ruleId: "STRUCTURE-004", file: "src/shared" },
    ]);

    const onlyKind = check(root, { rules: { "STRUCTURE-003": false } });
    expect(onlyKind.map(({ ruleId, location }) => ({ ruleId, file: location?.file }))).toEqual([
      { ruleId: "STRUCTURE-004", file: "src/shared" },
    ]);

    fs.unlinkSync(path.join(root, "src/shared"));
    fs.mkdirSync(path.join(root, "src/shared"));
    const featureRoot = path.join(root, "src/features/orders");
    fs.rmSync(featureRoot, { recursive: true });
    fs.symlinkSync(outside, featureRoot);
    const child = await checkWithFeatureFileNode(root, "src/features/orders/domain/model.ts");
    expect(child.diagnostics.some(({ ruleId, location }) =>
      ruleId === "STRUCTURE-003" && location?.file === "src/features/orders",
    )).toBe(true);
    expect(child.diagnostics.filter(({ location }) =>
      location?.file === "src/features/orders/domain/model.ts",
    )).toEqual([]);
  });

  it("does not apply required-kind checks to optional or illustrative symlink entries", async () => {
    const root = createRoot();
    const outside = path.join(root, "outside");
    fs.mkdirSync(outside);

    const optional = path.join(root, "src/features/orders/ui");
    fs.symlinkSync(outside, optional);
    expect(check(root, { rules: { "STRUCTURE-003": false } })).toEqual([]);
    fs.unlinkSync(optional);

    const required = "src/features/orders/domain/example.ts";
    fs.mkdirSync(path.dirname(path.join(root, required)), { recursive: true });
    fs.symlinkSync(outside, path.join(root, required));
    const illustrative = await checkWithFeatureFileNode(root, required, {
      rules: { "STRUCTURE-003": false },
    }, { presence: "illustrative", required: false });
    expect(illustrative.diagnostics).toEqual([]);
  });

  it("enforces exact required files even when another configured entrypoint satisfies BOUNDARY-007", async () => {
    const root = createRoot({ entrypoint: "index.tsx" });
    const required = "src/features/orders/public.ts";
    const result = await checkWithFeatureFileNode(root, required, {
      rules: { "BOUNDARY-007": { options: { entrypoints: ["index.tsx", "public.ts"] } } },
    });

    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].location?.file).toBe(required);
    expect(result.diagnostics[0].message).toContain(`Required architecture file "${required}" is missing`);
    expect(result.diagnostics[0].message).not.toContain("has no public entrypoint");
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
    expect(check(root).map(({ location }) => location?.file)).toContain(
      "src/features/orders/application/tests/linked.ts",
    );
  });

  it("reports symlinks without following them, unless their paths are ignored", () => {
    const root = createRoot();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-reference-outside-"));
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
      rules: { "STRUCTURE-006": { severity: "warning", exceptions: ["src/features/orders/hooks"] } },
    })).toEqual([]);
    expect(check(root, { ignores: ["src/features/orders/hooks/**"] })).toEqual([]);
    expect(check(root, { rules: { "STRUCTURE-006": false } })).toEqual([]);
    expect(check(root, { rules: { "STRUCTURE-006": { severity: "warning" } } })[0].severity)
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
