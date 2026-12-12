import { validateTestingSystemConfig, type RepositoryModelConfig, type TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { RepositoryEditorActions } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import { TestingPolicies } from "@explorer/features/seed-design/ui/components/repository/testing-policies.js";

const suite = {
  id: "client-unit", owner: "application:client" as const, kind: "unit" as const, runner: "vitest" as const,
  runnerVersion: "4.1.12", bridgeVersion: null, cwd: "client", config: "client/vitest.config.ts", command: null,
  retryPolicy: { retries: 0 }, requiredCapabilities: ["inventory" as const], files: { include: ["client/tests/**/*.unit.test.ts"], exclude: [] },
  timeoutMs: 1000, environment: "node" as const, participants: [], variants: [{ id: "default", required: true, project: null, platform: "any" as const, shards: [] }],
  prerequisites: [], coverage: { mode: "none" as const, metrics: [], thresholds: {}, include: [], exclude: [] },
};
const owner = { owner: "application:client" as const, sourceRoots: ["src"], testRoot: "tests", management: "managed" as const, reason: null };

function makeConfig(systemPatch: Partial<TestingSystemDeclaration> = {}): RepositoryModelConfig {
  return {
    catalogVersion: 1, workspaces: { client: { root: "client", manifest: "client/package.json" } },
    applications: { client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: [], architecture: null, testing: null, scaffolding: null, rules: {} } },
    packages: {}, unmanaged: {}, tooling: {}, testingSystem: {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: [owner], suites: [suite],
      gates: [], requirements: [], quarantine: [], deviations: [], ...systemPatch,
    },
  };
}
function editor(config: RepositoryModelConfig) {
  return vi.fn<RepositoryEditorActions["edit"]>((update) => {
    const next = update(config);
    const issue = next.testingSystem && validateTestingSystemConfig(next.testingSystem, next)[0];
    return issue ? `${issue.field}: ${issue.message}` : null;
  });
}

describe("testing policy editor", () => {
  it("creates a gate from declared owners, suites, variants and analyzer capabilities", () => {
    const config = makeConfig();
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    fireEvent.click(screen.getByRole("button", { name: /Test gates/ }));
    expect(screen.getByText("No test gates yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("textbox", { name: "Gate ID" })).toHaveValue("test-gate");
    expect(screen.getByLabelText("application:client")).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /client-unit/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "default" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));

    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.gates).toEqual([{ id: "test-gate", scopeOwners: [owner.owner],
      requiredSuites: [{ suite: suite.id, variants: ["default"] }], requiredCapabilities: [],
      policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }]);
  });

  it("preserves every existing requirement field while editing its description", () => {
    const requirement = { id: "CLIENT-001", owner: owner.owner, description: "Old behavior", critical: false, variants: ["default"],
      review: { required: true, reviewer: "client-team", reviewedAt: "2026-11-01T00:00:00Z", scope: "client API" } };
    const config = makeConfig({ requirements: [requirement] });
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    fireEvent.click(screen.getByRole("button", { name: /Behavior requirements/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit CLIENT-001" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Behavior requirement" }), { target: { value: "Updated behavior" } });
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));

    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.requirements[0]).toEqual({ ...requirement, description: "Updated behavior" });
  });

  it("round-trips an arbitrary requirement variant", () => {
    const config = makeConfig();
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    fireEvent.click(screen.getByRole("button", { name: /Behavior requirements/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Requirement ID" }), { target: { value: "CLIENT-CUSTOM" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Behavior requirement" }), { target: { value: "Supports the custom execution mode." } });
    fireEvent.click(screen.getByRole("button", { name: "Add required variants" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Required variants 2" }), { target: { value: "enterprise-region" } });
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));

    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.requirements[0]).toMatchObject({ id: "CLIENT-CUSTOM", variants: ["default", "enterprise-region"] });
  });

  it("accepts a custom rule ID and the same rule for another path", () => {
    const config = makeConfig({ deviations: [
      { ruleId: "CUSTOM-404", path: "apps/client/src/auth.ts", reason: "Tracked exception.", maintainer: "security", issue: "RA-404", expiresAt: "2027-01-01T00:00:00Z" },
    ] });
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    fireEvent.click(screen.getByRole("button", { name: /Tracked deviations/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("combobox", { name: "Analyzer rule ID" })).toHaveValue("TEST-001");
    fireEvent.change(screen.getByRole("combobox", { name: "Analyzer rule ID" }), { target: { value: "CUSTOM-404" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Affected path" }), { target: { value: "apps/client/src/session.ts" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Maintainer" }), { target: { value: "security" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Tracking issue" }), { target: { value: "RA-405" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Expires at (ISO date-time)" }), { target: { value: "2027-02-01T00:00:00Z" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Reason for deviation" }), { target: { value: "Separate tracked path." } });
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));

    expect(edit).toHaveBeenCalledOnce();
    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.deviations).toHaveLength(2);
    expect(next.testingSystem?.deviations[1]).toMatchObject({ ruleId: "CUSTOM-404", path: "apps/client/src/session.ts" });
  });
});
