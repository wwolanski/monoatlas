import { validateTestingSystemConfig, type RepositoryModelConfig, type TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { TestingPolicies } from "@web/features/seed-design/ui/components/repository/testing-policies.js";

const suite = {
  id: "client-unit", owner: "application:client" as const, kind: "unit" as const, runner: "vitest" as const,
  runnerVersion: "5.1.2", bridgeVersion: null, cwd: "client", config: "client/vitest.config.ts", command: null,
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
    fireEvent.change(screen.getByLabelText(/Expires at/), { target: { value: "2027-02-01T00:00" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Reason for deviation" }), { target: { value: "Separate tracked path." } });
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));

    expect(edit).toHaveBeenCalledOnce();
    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.deviations).toHaveLength(2);
    expect(next.testingSystem?.deviations[1]).toMatchObject({ ruleId: "CUSTOM-404", path: "apps/client/src/session.ts", expiresAt: "2027-02-01T00:00:00Z" });
  });

  it("previews an explicit v1 to v2 profile choice and preserves existing policy data", () => {
    const config = makeConfig({ requirements: [{ id: "CLIENT-001", owner: owner.owner, description: "Expected result", critical: true,
      variants: ["default"], review: { required: false, reviewer: null, reviewedAt: null, scope: null } }] });
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    expect(screen.getByText(/current v1 declaration is unchanged/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Apply the Vitest profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview change" }));
    expect(screen.getByRole("dialog", { name: "Review Vitest profile change" })).toHaveTextContent("monoatlas.testing-system/v1 → monoatlas.testing-system/v2");
    expect(screen.getByRole("dialog")).toHaveTextContent("Managed Vitest suites: client-unit");
    expect(edit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Apply v2 choice" }));
    expect(edit).toHaveBeenCalledOnce();
    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem).toMatchObject({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy: {
      scope: "all-managed-vitest", execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
      nestedAnalysis: { matlasCheckMaxWorkers: 1 },
    }, requirements: config.testingSystem?.requirements });
    expect(next.testingSystem?.owners).toEqual(config.testingSystem?.owners);
    expect(next.testingSystem?.suites).toEqual(config.testingSystem?.suites);
  });

  it("shows an explicit null choice for v2 and lets the user preview selecting the profile", () => {
    const config = makeConfig({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy: null });
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    expect(screen.getByText("The v2 declaration explicitly has no Vitest profile.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Keep v2 with no Vitest profile" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Apply the Vitest profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview change" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Apply to all managed Vitest suites");
    fireEvent.click(screen.getByRole("button", { name: "Apply v2 choice" }));

    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.apiVersion).toBe("monoatlas.testing-system/v2");
    expect(next.testingSystem?.vitestPolicy).toMatchObject({ scope: "all-managed-vitest" });
  });

  it("can explicitly migrate v1 to v2 with no Vitest profile", () => {
    const config = makeConfig();
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    fireEvent.click(screen.getByRole("radio", { name: "Keep v2 with no Vitest profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview change" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Explicitly no Vitest profile");
    fireEvent.click(screen.getByRole("button", { name: "Apply v2 choice" }));

    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.apiVersion).toBe("monoatlas.testing-system/v2");
    expect(next.testingSystem).toHaveProperty("vitestPolicy", null);
  });

  it("inspects the selected v2 profile and its managed Vitest suite count", () => {
    const config = makeConfig({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy: {
      scope: "all-managed-vitest", execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
      nestedAnalysis: { matlasCheckMaxWorkers: 1 },
    } });
    render(<TestingPolicies config={config} onEdit={editor(config)} />);

    expect(screen.getByText("Active for 1 managed Vitest suite.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Apply the Vitest profile" })).toBeChecked();
    expect(screen.queryByRole("button", { name: "Preview change" })).not.toBeInTheDocument();
  });

  it("edits a non-default v2 worker limit, validates it and preserves unrelated declarations", () => {
    const requirement = { id: "CLIENT-002", owner: owner.owner, description: "Keeps existing coverage", critical: false,
      variants: ["default"], review: { required: false, reviewer: null, reviewedAt: null, scope: null } };
    const config = makeConfig({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy: {
      scope: "all-managed-vitest", execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
      nestedAnalysis: { matlasCheckMaxWorkers: 4 },
    }, requirements: [requirement] });
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    const workers = screen.getByRole("spinbutton", { name: "Nested matlas check worker limit" });
    expect(workers).toHaveValue(4);
    fireEvent.change(workers, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview change" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Nested matlas check limit: 3 workers.");
    fireEvent.click(screen.getByRole("button", { name: "Apply v2 choice" }));

    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.vitestPolicy?.nestedAnalysis.matlasCheckMaxWorkers).toBe(3);
    expect(next.testingSystem?.requirements).toEqual([requirement]);
    expect(next.testingSystem?.suites).toEqual(config.testingSystem?.suites);
    expect(validateTestingSystemConfig(next.testingSystem!, next)).toEqual([]);
  });

  it("blocks preview when the nested worker limit is not a positive integer", () => {
    const config = makeConfig({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy: null });
    const edit = editor(config);
    render(<TestingPolicies config={config} onEdit={edit} />);

    fireEvent.click(screen.getByRole("radio", { name: "Apply the Vitest profile" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Nested matlas check worker limit" }), { target: { value: "0" } });
    expect(screen.getByRole("alert")).toHaveTextContent("positive whole number");
    expect(screen.getByRole("button", { name: "Preview change" })).toBeDisabled();
    expect(edit).not.toHaveBeenCalled();
  });
});
