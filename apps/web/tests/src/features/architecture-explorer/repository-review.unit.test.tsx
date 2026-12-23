import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RepositoryReview } from "@web/features/architecture-explorer/index.js";

const { compareAnalysisReports, compareRepositoryDesigns, getRepositoryDesignGraphs, readAnalysisReviewReport, resolveRepositoryModel } = vi.hoisted(() => ({
  compareAnalysisReports: vi.fn(), compareRepositoryDesigns: vi.fn(), getRepositoryDesignGraphs: vi.fn(), readAnalysisReviewReport: vi.fn(), resolveRepositoryModel: vi.fn(),
}));

vi.mock(import("@monoatlas/analyzer/architecture"), async (importOriginal) => ({
  ...await importOriginal(),
  compareAnalysisReports, compareRepositoryDesigns, getRepositoryDesignGraphs, readAnalysisReviewReport, resolveRepositoryModel,
}));

const report = {
  apiVersion: "monoatlas.analysis/v2", analyzerVersion: "2.0.0",
  configuration: { fingerprint: "cfg-1" }, freshness: { status: "current", fingerprint: "input-1" },
  graph: { status: "error", edges: [], unknown: [], errors: [] },
  styles: [{ kind: "stylesheet-importers", path: "apps/store/src/ui.module.css", importers: 2, coverage: "unknown", unknown: ["dynamic import" ] }],
  styleEvidence: [{ owner: "application:store", coverage: "unknown", reason: "dynamic stylesheet loading" }],
  diagnostics: [{
    ruleId: "IMPORT-001", capability: "architecture", provider: { id: "tsserver", rule: "dependency-boundary" }, severity: "warning",
    certainty: "confirmed", location: { file: "apps/store/src/features/orders/ui.ts", line: 7 }, message: "Import crosses a boundary.",
    evidence: { chain: ["orders/ui.ts", "shared/date.ts"] }, fix: { available: true, automatic: false, message: "Move the dependency behind a port." },
  }],
};

function setup() {
  const config = { catalogVersion: 1, fingerprint: "cfg-1" };
  const baseline = { catalogVersion: 1, fingerprint: "baseline" };
  resolveRepositoryModel.mockImplementation((value: { fingerprint: string }) => ({
    fingerprint: value.fingerprint,
    applications: [{ id: "store", root: "apps/store", owner: { kind: "application", applicationId: "store", workspaceId: "store" }, units: [
      { id: "orders", path: "apps/store/src/features/orders", owner: { kind: "business-unit", applicationId: "store", unitId: "orders", workspaceId: "store" } },
      { id: "billing", path: "apps/store/src/features/billing", owner: { kind: "business-unit", applicationId: "store", unitId: "billing", workspaceId: "store" } },
    ] }], packages: [],
  }));
  getRepositoryDesignGraphs.mockReturnValue({
    imports: { status: "not-run", edges: [], unknown: [], provenance: null },
    allowedDependencies: { status: "declared", declarations: [{ owner: { kind: "business-unit", applicationId: "store", unitId: "orders" }, packageName: "shared-core", status: "declared", allowedDependencies: ["zod"], provenance: "config.packages.shared-core.policy.allowedDependencies" }] },
    ports: { status: "not-run", unitGraphs: [], packageGraphs: [], serverDeclarations: [{ owner: { kind: "business-unit", applicationId: "store", unitId: "orders" }, applicationId: "store", unitId: "orders", enabled: true, provenance: "config.applications.store.architecture.modules.orders.portsAndAdapters" }] },
    api: { status: "declared", nodes: [{ kind: "contract", id: "contract:orders", owner: { kind: "business-unit", applicationId: "store", unitId: "orders" }, provenance: "config.system.contracts.orders" }], edges: [], provenance: "config.system" }, execution: { status: "not-run" },
  });
  compareRepositoryDesigns.mockReturnValue({ status: "changed", changes: [], affectedOwners: [], consumers: { after: { status: "unknown" } }, manualTasks: [], execution: { status: "not-run" } });
  compareAnalysisReports.mockReturnValue({
    apiVersion: "monoatlas.analysis-comparison/v1", status: "changed", validation: { status: "valid", before: [], after: [] },
    findings: { status: "partial", introduced: [{ ruleId: "IMPORT-002", message: "New boundary issue" }], resolved: [], changed: [], unchangedCount: 0, uncertain: { introduced: 1, resolved: 0 } },
    policyChanges: { status: "observed", introduced: [], resolved: [], changed: [], unchangedCount: 1 },
    dependencies: { status: "partial", introduced: [], resolved: [], changed: [], unchangedCount: 0 },
    publicContracts: { status: "unknown", introduced: [], resolved: [], changed: [], unchangedCount: 0 },
    verification: { status: "observed", introduced: [], resolved: [], changed: [], unchangedCount: 3 },
    freshness: { before: { status: "current" }, after: { status: "stale" }, sourceChanged: true },
    limitations: ["Analysis scopes differ between the reports."],
  });
  readAnalysisReviewReport.mockImplementation((input: unknown, options?: { expectedConfigFingerprint?: string }) => {
    const value = typeof input === "string" ? JSON.parse(input) as typeof report : input as typeof report;
    if (value.apiVersion !== "monoatlas.analysis/v2") return {
      apiVersion: "monoatlas.analysis-review/v1", status: "error", validation: { status: "invalid", issues: [{ code: "unsupported-version", field: "apiVersion", message: "Unsupported report version." }] },
      report: value, source: { apiVersion: value.apiVersion, analyzerVersion: null, configFingerprint: null, inputFingerprint: null },
      freshness: { status: "unknown", configuration: { status: "unknown" }, input: { status: "unknown" } }, graphs: null, analysis: null, execution: { status: "not-run" },
    };
    const configStatus = options?.expectedConfigFingerprint === undefined || value.configuration.fingerprint === options.expectedConfigFingerprint ? "current" : "stale";
    const edges = [
      { path: "apps/store/src/features/orders/ui.ts", kind: "value", runtime: "value", status: "resolved", specifier: "shared/date", fromWorkspaceId: "store", provenance: "analysis.graph.edges" },
      { path: "apps/store/src/features/billing/types.ts", kind: "type", runtime: "erased", status: "resolved", specifier: "shared/types", fromWorkspaceId: "store", provenance: "analysis.graph.edges" },
    ];
    return {
      apiVersion: "monoatlas.analysis-review/v1", status: "complete", validation: { status: "valid", issues: [] }, report: value,
      source: { apiVersion: value.apiVersion, analyzerVersion: value.analyzerVersion, configFingerprint: value.configuration.fingerprint, inputFingerprint: "input-1", freshness: { status: "current" } },
      freshness: { status: configStatus, configuration: { status: configStatus }, input: { status: "current" } },
      graphs: {
        imports: { status: "error", edges, unknown: [{ path: "apps/store/src/features/orders/unknown.ts", reason: "computed target" }], errors: [{ provider: "resolver", message: "Graph provider failed." }], provenance: "analysis.graph.edges" },
        allowedDependencies: { status: "declared", declarations: [] }, ports: { status: "error", sources: [{ provenance: "analysis.graph.ports", graph: { errors: [{ message: "port graph failed" }], unknown: [{ message: "port uncertain" }] } }] },
        api: { status: "unknown", entries: [], declarationEntries: [], unknown: [{ message: "API target unresolved" }], errors: [{ message: "API provider failed" }], provenance: "analysis.graph.packageContractFacts" },
      },
      analysis: { status: "partial", errors: [{ provider: "tsserver", message: "Provider unavailable." }], diagnostics: value.diagnostics, execution: { records: [{ status: "disabled", ruleId: "RULE-OFF" }, { status: "excepted", ruleId: "RULE-EXCEPT" }, { status: "unknown", ruleId: "RULE-UNKNOWN" }] }, coverage: [], unknown: [{ message: "coverage unavailable" }] },
      execution: { status: "not-run" },
    };
  });
  return { config, baseline };
}

function openReportDialog(): void {
  fireEvent.click(screen.getByRole("button", { name: "Analysis report" }));
}

function openReportInput(): HTMLTextAreaElement {
  openReportDialog();
  fireEvent.click(screen.getByText("Paste report JSON"));
  return screen.getByLabelText("Analysis report JSON");
}

function openPlanInput(): HTMLTextAreaElement {
  openReportDialog();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Change plan" }), { key: "Enter" });
  fireEvent.click(screen.getByText("Paste plan JSON"));
  return screen.getByLabelText("Change plan JSON");
}

describe("RepositoryReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("imports CLI JSON, shows version and fingerprints, and exports the exact original JSON", async () => {
    const { config, baseline } = setup();
    const source = ` {\n  "apiVersion": "monoatlas.analysis/v2",\n  "analyzerVersion": "2.0.0",\n  "configuration": {"fingerprint":"cfg-1"},\n  "freshness": {"status":"current","fingerprint":"input-1"},\n  "graph": {"status":"error","edges":[],"unknown":[],"errors":[]},\n  "diagnostics": []\n} `;
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: source } });

    expect(screen.getByText(/Report version: monoatlas.analysis\/v2/)).toBeTruthy();
    expect(screen.getByText(/Input fingerprint: input-1/)).toBeTruthy();
    expect(screen.getByText(/workspace freshness: current/)).toBeTruthy();
    expect(screen.getByText(/Analysis execution by this panel: not-run/)).toBeTruthy();
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:report");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Export original report JSON" }));
    expect(createUrl).toHaveBeenCalledWith(expect.any(Blob));
    const exported = createUrl.mock.calls[0]?.[0] as Blob;
    const exportedText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("Exported report was not text."));
      };
      reader.onerror = () => reject(reader.error instanceof Error ? reader.error : new Error("Could not read exported report."));
      reader.readAsText(exported);
    });
    expect(exportedText).toBe(source);
    expect(click).toHaveBeenCalledOnce();
    createUrl.mockRestore(); click.mockRestore();
  });

  it("compares two imported reports with the shared analyzer contract and explains partial evidence", () => {
    const { config, baseline } = setup();
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    openReportDialog();
    fireEvent.keyDown(screen.getByRole("tab", { name: "Compare reports" }), { key: "Enter" });
    fireEvent.click(screen.getByText("Paste before report"));
    fireEvent.change(screen.getByLabelText("Before report JSON"), { target: { value: JSON.stringify(report) } });
    expect(readAnalysisReviewReport).toHaveBeenCalledWith(JSON.stringify(report));
    expect(screen.getByText("before report JSON")).toBeTruthy();
    fireEvent.click(screen.getByText("Paste after report"));
    const after = { ...report, configuration: { fingerprint: "cfg-2" }, freshness: { status: "current", fingerprint: "input-2" }, diagnostics: [] };
    fireEvent.change(screen.getByLabelText("After report JSON"), { target: { value: JSON.stringify(after) } });
    expect(screen.getByText("after report JSON")).toBeTruthy();

    expect(compareAnalysisReports.mock.calls.at(-1)).toEqual([report, after]);
    fireEvent.click(screen.getAllByText("Evidence")[0]);
    expect(screen.getAllByText(/New boundary issue/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Finding changes may reflect different scopes/)).toBeTruthy();
    expect(screen.getByText("Before input: current")).toBeTruthy();
    expect(screen.getByText("After input: stale")).toBeTruthy();
    expect(screen.getByText("Analysis scopes differ between the reports.")).toBeTruthy();
    expect(screen.getByText("Public package entries")).toBeTruthy();
  });

  it("keeps valid imported reports visible when nested comparison data throws", () => {
    const { config, baseline } = setup();
    compareAnalysisReports.mockImplementationOnce(() => { throw new Error("Malformed nested comparison data."); });
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    openReportDialog();
    fireEvent.keyDown(screen.getByRole("tab", { name: "Compare reports" }), { key: "Enter" });
    fireEvent.click(screen.getByText("Paste before report"));
    fireEvent.change(screen.getByLabelText("Before report JSON"), { target: { value: JSON.stringify(report) } });
    fireEvent.click(screen.getByText("Paste after report"));
    fireEvent.change(screen.getByLabelText("After report JSON"), { target: { value: JSON.stringify(report) } });

    expect(screen.getByText("before report JSON")).toBeTruthy();
    expect(screen.getByText("after report JSON")).toBeTruthy();
    expect(screen.getByText("comparison unavailable")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Malformed nested comparison data.");
  });

  it("shows config declarations before report import and distinguishes not-run evidence", () => {
    const { config, baseline } = setup();
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    openReportDialog();
    fireEvent.click(screen.getByRole("button", { name: "Allowed dependencies" }));
    expect(screen.getAllByText(/shared-core/).length).toBeGreaterThan(0);
    expect(screen.getByText("declared")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "API" }));
    expect(screen.getByText(/contract:orders/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Imports" }));
    expect(screen.getAllByText(/not-run/).length).toBeGreaterThan(0);
  });

  it("marks imported evidence stale after the current workspace config changes", () => {
    const { config, baseline } = setup();
    const view = render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: JSON.stringify(report) } });
    expect(screen.getByText(/workspace freshness: current/)).toBeTruthy();
    view.rerender(<Theme><RepositoryReview config={{ ...config, fingerprint: "cfg-2" } as never} baseline={baseline as never} /></Theme>);
    expect(screen.getByText(/Configuration: stale · workspace freshness: stale/)).toBeTruthy();
  });

  it("keeps the selected report when a new import is invalid", () => {
    const { config, baseline } = setup();
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    const input = openReportInput();
    fireEvent.change(input, { target: { value: JSON.stringify(report) } });
    fireEvent.change(input, { target: { value: JSON.stringify({ ...report, apiVersion: "monoatlas.analysis/v99" }) } });
    expect(screen.getByText(/workspace freshness: current/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Unsupported report version.");
  });

  it("maps actual report workspace paths to business owners and filters real value/type edge kinds", () => {
    const { config, baseline } = setup();
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: JSON.stringify(report) } });
    const observed = within(screen.getByRole("region", { name: "Observed imports" }));
    expect(observed.getAllByText(/orders\/ui\.ts/).length).toBeGreaterThan(0);
    expect(observed.getAllByText(/billing\/types\.ts/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Filter owner"), { target: { value: "business-unit:store/orders" } });
    expect(observed.getAllByText(/orders\/ui\.ts/).length).toBeGreaterThan(0);
    expect(observed.queryByText(/billing\/types\.ts/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Runtime"));
    expect(observed.getAllByText(/orders\/ui\.ts/).length).toBeGreaterThan(0);
    expect(observed.queryByText(/billing\/types\.ts/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Runtime"));
    fireEvent.click(screen.getByLabelText("Type-only"));
    fireEvent.change(screen.getByLabelText("Filter owner"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Search evidence"), { target: { value: "shared/types" } });
    fireEvent.change(screen.getByLabelText("Filter provenance"), { target: { value: "analysis.graph.edges" } });
    expect(observed.getAllByText(/billing\/types\.ts/).length).toBeGreaterThan(0);
    expect(observed.queryByText(/orders\/ui\.ts/)).toBeNull();
  });

  it("surfaces provider errors, unknown evidence, real diagnostic source, chain, and repair", () => {
    const { config, baseline } = setup();
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: JSON.stringify(report) } });
    expect(screen.getByText(/Provider unavailable/)).toBeTruthy();
    expect(screen.getByText(/computed target/)).toBeTruthy();
    expect(screen.getByText(/API target unresolved/)).toBeTruthy();
    expect(screen.getByText(/port graph failed/)).toBeTruthy();
    expect(screen.getByText(/RULE-OFF/)).toBeTruthy();
    expect(screen.getByText("Import crosses a boundary.")).toBeTruthy();
    expect(screen.getByText(/apps\/store\/src\/features\/orders\/ui\.ts:7/)).toBeTruthy();
    expect(screen.getAllByText(/Move the dependency behind a port/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Search diagnostics"), { target: { value: "RULE-OFF" } });
    expect(screen.queryByText("Import crosses a boundary.")).toBeNull();
  });

  it("shows excluded paths and selection limitations from an imported report", () => {
    const { config, baseline } = setup();
    const selected = { ...report,
      workspace: { selection: { status: "git", digest: "selection-1", limitations: ["Git membership is partial."] } },
      coverage: { excluded: [{ path: "apps/store/src/generated.ts", owner: "store", reason: "gitignore" }] },
    };
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: JSON.stringify(selected) } });
    const section = screen.getByRole("region", { name: "Repository file selection" });
    expect(section.textContent).toContain("selection-1");
    expect(section.textContent).toContain("apps/store/src/generated.ts");
    expect(section.textContent).toContain("gitignore");
    expect(section.textContent).toContain("Git membership is partial.");
  });

  it("shows the diagnostic filePath when the report uses that field", () => {
    const { config, baseline } = setup();
    const reportWithFilePath = { ...report, diagnostics: [{ ...report.diagnostics[0], location: undefined, filePath: "apps/store/src/features/orders/actual.ts", line: 7 }] };
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: JSON.stringify(reportWithFilePath) } });

    expect(screen.getByText(/actual\.ts:7/)).toBeTruthy();
  });

  it("renders style inventory observations and keeps their limits visible", () => {
    const { config, baseline } = setup();
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: JSON.stringify(report) } });

    expect(screen.getByRole("region", { name: "Style inventory observations" })).toBeTruthy();
    expect(screen.getByText(/informational/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Style inventory observations" }).textContent).toContain("dynamic stylesheet loading");
  });

  it("accepts only the R8 change-plan v3 envelope and presents it as review-only", () => {
    const { config, baseline } = setup();
    render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openPlanInput(), { target: { value: JSON.stringify({ apiVersion: "monoatlas.change-plan/v3", id: "fake", operations: [], tasks: [] }) } });
    expect(screen.getByRole("alert").textContent).toMatch(/change-plan\/v3 review envelope/);
    const plan = {
      apiVersion: "monoatlas.change-plan/v3", id: "plan-1", root: "/repo", executable: false, status: "requires-work",
      change: { kind: "add-feature" }, scope: { path: "apps/store/src/features/orders" }, operations: [{ kind: "create-file", path: "src/x.ts" }],
      tasks: [{ code: "review", message: "Review" }], blockers: [], preconditions: [], risks: ["manual review"],
      impact: { consumers: ["orders"], analysis: "not-run" }, fingerprints: { configuration: "cfg", catalog: "catalog", files: "files" },
    };
    fireEvent.change(screen.getByLabelText("Change plan JSON"), { target: { value: JSON.stringify(plan) } });
    expect(screen.getByText(/Verify its current fingerprints with matlas validate-plan/)).toBeTruthy();
    expect(screen.getByText("Version: monoatlas.change-plan/v3")).toBeTruthy();
    expect(screen.getByText(/Operations: 1/)).toBeTruthy();
    expect(screen.getByText(/Plan preview · no apply/)).toBeTruthy();
  });

  it("caps large evidence lists and findings at 200 with explicit continuation or narrowing", () => {
    const { config, baseline } = setup();
    getRepositoryDesignGraphs.mockReturnValue({
      imports: { status: "not-run", edges: [], unknown: [], provenance: null },
      allowedDependencies: { status: "declared", declarations: Array.from({ length: 205 }, (_, index) => ({ owner: "orders", packageName: `package-${index}`, status: "declared", provenance: "config.packages" })) },
      ports: { status: "not-run", unitGraphs: [], packageGraphs: [], serverDeclarations: [] },
      api: { status: "declared", nodes: [], edges: [], provenance: "config.system" }, execution: { status: "not-run" },
    });
    const large = { ...report, diagnostics: Array.from({ length: 205 }, (_, index) => ({ ruleId: `RULE-${index}`, message: `finding ${index}` })) };
    const view = render(<Theme><RepositoryReview config={config as never} baseline={baseline as never} /></Theme>);
    fireEvent.change(openReportInput(), { target: { value: JSON.stringify(large) } });
    expect(screen.getByText(/Showing 200 of 205 matching findings/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load next 200" }));
    expect(screen.queryByRole("button", { name: "Load next 200" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Allowed dependencies" }));
    expect(screen.getByText(/Showing the first 200 entries\. Narrow the filters/)).toBeTruthy();
    view.unmount();
  });
});
