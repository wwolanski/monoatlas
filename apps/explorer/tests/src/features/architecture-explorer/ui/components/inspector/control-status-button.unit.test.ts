import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getControlCoverage } from "@monoatlas/analyzer/architecture";

import { ControlStatusButton } from "@explorer/features/architecture-explorer/ui/components/inspector/control-status-button.js";

const path = "src/features/orders";
const executor = { provider: "fixture", integration: "script", rule: "BOUNDARY-003" };
const common = { path, rules: ["BOUNDARY-003"], definitions: [{ code: "BOUNDARY-003", executors: [executor] }] };
const execution = { apiVersion: "monoatlas.execution/v1" as const, records: [{ executor, ruleId: "BOUNDARY-003", status: "completed" as const,
  scope: { kind: "paths" as const, paths: [path], coverage: "observed" as const, description: "Checked the selected location" } }] };

describe("control status icons reflect actual coverage evidence", () => {
  it.each([
    { coverage: getControlCoverage(common), label: "Not run", status: "not-run", icon: "clock-3" },
    { coverage: getControlCoverage({ ...common, execution }), label: "Passed", status: "passed", icon: "circle-check" },
    { coverage: getControlCoverage({ ...common, execution, diagnostics: [{ ruleId: "BOUNDARY-003", location: { file: path } }] }), label: "Violations", status: "violations", icon: "triangle-alert" },
    { coverage: getControlCoverage({ ...common, execution: { ...execution, records: [{ ...execution.records[0], status: "failed" }] } }), label: "Execution failed", status: "failed", icon: "circle-x" },
    { coverage: getControlCoverage({ ...common, availableExecutors: [] }), label: "No executor", status: "unavailable", icon: "unplug" },
    { coverage: getControlCoverage({ ...common, controls: { "BOUNDARY-003": { enabled: false } } }), label: "Disabled", status: "disabled", icon: "power-off" },
    { coverage: getControlCoverage({ ...common, execution: { ...execution, records: [] } }), label: "Unknown", status: "unknown", icon: "circle-help" },
  ])("renders $label without exposing a separate status label", ({ coverage, label, status, icon }) => {
    const markup = renderToStaticMarkup(createElement(Theme, {}, createElement(ControlStatusButton, { rule: coverage.rules[0] })));
    expect(markup).toContain(`aria-label="Control status for BOUNDARY-003: ${label}"`);
    expect(markup).toContain(`data-status="${status}"`);
    expect(markup).toContain(`lucide-${icon}`);
    expect(markup).not.toContain(">Not run<");
  });
});
import { Theme } from "@radix-ui/themes";
