import { validateTestingSystemConfig, type RepositoryModelConfig, type TestingSuiteDeclaration, type TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { TestingSuites } from "@web/features/seed-design/ui/components/repository/testing-suites.js";

const owner = "application:client" as const;
const suite: TestingSuiteDeclaration = {
  id: "client-unit", owner, kind: "unit", runner: "vitest", runnerVersion: "5.1.2", bridgeVersion: null,
  cwd: "client", config: "client/vitest.config.ts", command: null, retryPolicy: { retries: 0 },
  requiredCapabilities: ["inventory"], files: { include: ["client/tests/**/*.unit.test.ts"], exclude: [] }, timeoutMs: 1000,
  environment: "node", participants: [], variants: [{ id: "default", required: true, project: null, platform: "any", shards: [] }],
  prerequisites: [], coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
};

function makeSystem(suiteOverrides: Partial<TestingSystemDeclaration> = {}): TestingSystemDeclaration {
  return {
    apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
    owners: [{ owner, sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
    suites: [suite], gates: [], requirements: [], quarantine: [], deviations: [], ...suiteOverrides,
  };
}

function makeConfig(system = makeSystem()): RepositoryModelConfig {
  return {
    catalogVersion: 1,
    workspaces: { client: { root: "client", manifest: "client/package.json" } },
    applications: { client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: [],
      architecture: null, testing: null, scaffolding: null, rules: {} } },
    packages: {}, unmanaged: {}, tooling: {}, testingSystem: system,
  };
}

function editing(config: RepositoryModelConfig) {
  const edit = vi.fn<RepositoryEditorActions["edit"]>((update) => {
    const next = update(config);
    const issue = next.testingSystem && validateTestingSystemConfig(next.testingSystem, next)[0];
    return issue ? `${issue.field}: ${issue.message}` : null;
  });
  return edit;
}

describe("testing suite editor", () => {
  it("creates a technical suite with schema paths and language appropriate file globs", async () => {
    const config: RepositoryModelConfig = { ...makeConfig({ ...makeSystem(), owners: [
      ...makeSystem().owners,
      { owner: "technical:tools", sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: "Tooling is being inventoried." },
    ] }), workspaces: { ...makeConfig().workspaces, tools: { root: "tools", manifest: null } },
    technical: { tools: { workspaceId: "tools", language: "csharp", reason: "Build tools." } } };
    const edit = editing(config);
    render(<TestingSuites config={config} owner="technical:tools" onEdit={edit} />);

    fireEvent.click(screen.getByRole("button", { name: "New test suite" }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: /File patterns/ }));
    expect(screen.getByRole("textbox", { name: "Included file patterns 1" })).toHaveValue("tools/tests/**/*");
    await user.click(screen.getByRole("tab", { name: /Overview/ }));
    expect(screen.getByRole("combobox", { name: "Runner" })).toHaveValue("external");
  });

  it("updates proposed file patterns and keeps an authored ID as a new suite changes level", async () => {
    const config = makeConfig();
    render(<TestingSuites config={config} owner={owner} onEdit={editing(config)} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New test suite" }));
    await user.click(screen.getByRole("radio", { name: "Integration" }));
    const id = screen.getByRole("textbox", { name: "Suite ID" });
    expect(id).toHaveValue("application-client-integration-vitest");
    fireEvent.change(id, { target: { value: "checkout" } });
    await user.click(screen.getByRole("radio", { name: "End to end" }));
    expect(id).toHaveValue("checkout");
    await user.click(screen.getByRole("tab", { name: "File patterns" }));
    expect(screen.getByRole("textbox", { name: "Included file patterns 1" })).toHaveValue("client/tests/**/*.e2e.test.*");
  });

  it("creates a complete v3 suite with explicit null policy when the Vitest profile is disabled", () => {
    const config = makeConfig(makeSystem({ apiVersion: "monoatlas.testing-system/v3", vitestPolicy: null,
      suites: [{ ...suite, executionPolicy: null }] }));
    const edit = editing(config);
    render(<TestingSuites config={config} owner={owner} onEdit={edit} />);

    fireEvent.click(screen.getByRole("button", { name: "New test suite" }));
    fireEvent.click(screen.getByRole("radio", { name: "Integration" }));
    fireEvent.click(screen.getByRole("button", { name: "Save suite" }));

    expect(edit).toHaveBeenCalledOnce();
    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.apiVersion).toBe("monoatlas.testing-system/v3");
    expect(next.testingSystem?.suites[1]).toMatchObject({ id: "application-client-integration-vitest", executionPolicy: null });
    expect(validateTestingSystemConfig(next.testingSystem!, next)).toEqual([]);
  });

  it("does not invent an executable or version for an external runner", () => {
    const config = makeConfig();
    render(<TestingSuites config={config} owner={owner} onEdit={editing(config)} />);
    fireEvent.click(screen.getByRole("button", { name: "New test suite" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Runner" }), { target: { value: "external" } });

    expect(screen.getAllByRole("textbox", { name: "Runner version" }).at(-1)).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "External executable" })).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Save suite" }));
    expect(screen.getAllByRole("alert").at(-1)?.textContent).toContain("exact");
  });

  it("updates the runner version, environment, command, and coverage coherently", () => {
    const config = makeConfig();
    const edit = editing(config);
    render(<TestingSuites config={config} owner={owner} onEdit={edit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit suite client-unit" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Runner" }), { target: { value: "playwright" } });
    expect(screen.getByRole("textbox", { name: "Runner version" })).toHaveValue("1.64.1");
    expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue("browser");
    fireEvent.click(screen.getByRole("button", { name: "Save suite" }));
    expect(edit).toHaveBeenCalledOnce();
    const next = edit.mock.calls[0]?.[0](config);
    expect(next.testingSystem?.suites[0]).toMatchObject({ runner: "playwright", environment: "browser", command: null,
      bridgeVersion: null, coverage: { mode: "none", include: [], metrics: [] } });
  });

  it("rejects deletion while preserving gate and quarantine references", () => {
    const config = makeConfig(makeSystem({ gates: [{ id: "client-gate", scopeOwners: [owner],
      requiredSuites: [{ suite: suite.id, variants: ["default"] }], requiredCapabilities: ["inventory"],
      policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      quarantine: [{ suite: suite.id, caseId: null, variant: "default", reason: "Flaky network dependency.",
        maintainer: "team", issue: "RA-4", expiresAt: "2027-01-01T00:00:00Z" }] }));
    const edit = editing(config);
    render(<TestingSuites config={config} owner={owner} onEdit={edit} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove suite client-unit" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove suite" }));

    expect(screen.getByRole("alertdialog")).toHaveTextContent("client-gate");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("quarantine");
    expect(screen.getByRole("button", { name: "Remove suite" })).toBeDisabled();
    expect(edit).not.toHaveBeenCalled();
  });

  it("handles null in the advanced editor as a validation message", () => {
    const config = makeConfig();
    const edit = editing(config);
    render(<TestingSuites config={config} owner={owner} onEdit={edit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit suite client-unit" }));
    const advancedSummary = screen.getAllByText("Advanced suite declaration").at(0);
    expect(advancedSummary).toBeTruthy();
    if (advancedSummary) fireEvent.click(advancedSummary);
    fireEvent.change(screen.getByRole("textbox", { name: "Advanced suite declaration" }), { target: { value: "null" } });
    fireEvent.click(screen.getByRole("button", { name: "Save advanced suite declaration" }));

    expect(screen.getByRole("alert").textContent).toContain("must be a JSON object");
    expect(edit).not.toHaveBeenCalled();
  });

  it("reloads guided fields when the saved suite changes elsewhere", () => {
    const config = makeConfig();
    const edit = editing(config);
    const { rerender } = render(<TestingSuites config={config} owner={owner} onEdit={edit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit suite client-unit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Suite ID" }), { target: { value: "local-draft" } });

    const updatedSuite = { ...suite, cwd: "client/subdirectory" };
    const updatedConfig = makeConfig(makeSystem({ suites: [updatedSuite] }));
    rerender(<TestingSuites config={updatedConfig} owner={owner} onEdit={editing(updatedConfig)} />);
    expect(screen.getByRole("textbox", { name: "Suite ID" })).toHaveValue(suite.id);
    expect(screen.getByRole("textbox", { name: "Working directory" })).toHaveValue("client/subdirectory");
  });
});
