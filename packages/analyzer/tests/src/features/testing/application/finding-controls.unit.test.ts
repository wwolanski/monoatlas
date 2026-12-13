import { describe, expect, it } from "vitest";

import { projectTestingEvidenceFindings } from "#src/features/testing/application/finding-controls.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

const client = testingOwner({ owner: "application:client", ownerKind: "application", root: "apps/client" });
const system = {
  owners: [testingOwner(), client],
  suites: [testingSuite({ id: "client", owner: client.owner, ownerRoot: client.root,
    runner: "vitest", runnerVersion: "4.1.12", config: "apps/client/vitest.config.js" })],
};
const finding = { ruleId: "TEST-031", file: "apps/client/tests/e2e/checkout.e2e.test.ts", passed: false, status: "violation" };

describe("test evidence diagnostic controls", () => {
  it("preserves the failed evidence fact while disabling only its diagnostic", () => {
    const result = projectTestingEvidenceFindings({ system, findings: [finding], rules: { "TEST-031": false } });
    expect(result.findings[0]).toMatchObject({ passed: false, status: "violation", enabled: false });
    expect(result.diagnostics).toEqual([]);
  });

  it("applies the physical owner's severity and path exceptions independently", () => {
    const result = projectTestingEvidenceFindings({ system, findings: [finding, { ...finding, file: "apps/client/tests/integration/order.integration.test.ts" }],
      rules: { "TEST-031": { severity: "error" } }, applications: [{ id: "client", rules: {
        "TEST-031": { severity: "warning", exceptions: ["apps/client/tests/e2e/**"] },
      } }] });
    expect(result.findings.map(({ owner, severity, excepted }) => ({ owner, severity, excepted }))).toEqual([
      { owner: "application:client", severity: "warning", excepted: true },
      { owner: "application:client", severity: "warning", excepted: false },
    ]);
    expect(result.diagnostics).toHaveLength(1);
  });

  it("anchors aggregate coverage controls to the suite declaration without inventing a source file", () => {
    const result = projectTestingEvidenceFindings({ system, findings: [{ ruleId: "TEST-032", suiteId: "client", passed: false }],
      applications: [{ id: "client", rules: { "TEST-032": { severity: "info", exceptions: ["apps/client/src/**"] } } }] });
    expect(result.findings[0]).toMatchObject({ owner: "application:client", severity: "info", excepted: false,
      controlPath: "apps/client/vitest.config.js" });
    expect(result.findings[0].file).toBeUndefined();
    expect(result.diagnostics).toHaveLength(1);
  });

  it.each([
    ["TEST-028", { file: finding.file }, finding.file],
    ["TEST-029", { file: "apps/client/tests/support/extra.js" }, "apps/client/tests/support/extra.js"],
    ["TEST-030", { suiteId: "client" }, "apps/client/vitest.config.js"],
    ["TEST-031", { file: finding.file }, finding.file],
    ["TEST-032", { suiteId: "client" }, "apps/client/vitest.config.js"],
    ["TEST-033", { suiteId: "client" }, "apps/client/vitest.config.js"],
    ["TEST-034", { owner: "application:client" }, ".monoatlas/config.yaml"],
  ])("keeps %s evidence failed while independently controlling its diagnostic", (ruleId, subject, controlPath) => {
    const observed = { ruleId, ...subject, passed: false, status: "violation" };
    const project = (control: { enabled?: boolean; severity?: string; exceptions?: string[] }) => projectTestingEvidenceFindings({ system, findings: [observed], rules: { [ruleId]: control } });
    const disabled = project({ enabled: false });
    expect(disabled.diagnostics).toEqual([]);
    expect(disabled.findings[0]).toMatchObject({ passed: false, status: "violation", enabled: false, controlPath });
    const warning = project({ severity: "warning" });
    expect(warning.diagnostics).toHaveLength(1);
    expect(warning.diagnostics[0]).toMatchObject({ ruleId, severity: "warning", passed: false });
    const excepted = project({ exceptions: [controlPath] });
    expect(excepted.diagnostics).toEqual([]);
    expect(excepted.findings[0]).toMatchObject({ passed: false, status: "violation", excepted: true, controlPath });
    expect(project({ exceptions: ["unrelated/**"] }).diagnostics).toHaveLength(1);
  });
});
