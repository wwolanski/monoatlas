import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { OperationResultPreview } from "@web/features/operations/ui/components/operation-result-preview.js";

describe("operation result browser", () => {
  it("explores, pages and filters a nested CLI result", async () => {
    const user = userEvent.setup();
    const rules = Array.from({ length: 28 }, (_, index) => ({ id: `RULE-${index}`, summary: `Requirement ${index}` }));
    render(<OperationResultPreview stdout={JSON.stringify({ rules })} truncated={false} />);
    await user.click(screen.getByRole("button", { name: "Open result field rules" }));
    expect(screen.queryByText("Requirement 27")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next fields" }));
    await user.click(screen.getByRole("button", { name: "Open result field 27" }));
    expect(screen.getByText("RULE-27")).toBeVisible();
    await user.click(within(screen.getByRole("navigation", { name: "Result path" })).getByRole("button", { name: "rules" }));
    await user.type(screen.getByRole("searchbox", { name: "Filter result fields" }), "Requirement 27");
    expect(screen.getByRole("button", { name: "Open result field 27" })).toBeVisible();
    expect(screen.queryByText("Requirement 0")).not.toBeInTheDocument();
  });

  it("leaves text and incomplete JSON to the raw output view", () => {
    const { rerender } = render(<OperationResultPreview stdout="MonoAtlas help" truncated={false} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    rerender(<OperationResultPreview stdout='{"message":"fragment"}' truncated />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    rerender(<OperationResultPreview stdout='{"message":' truncated={false} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("requires matching report version and evidence fingerprint when a run summary is available", () => {
    const stdout = JSON.stringify({ apiVersion: "monoatlas.analysis/v2", command: "check", evidenceFingerprint: "evidence-1",
      status: "passed", ok: true, diagnostics: [], errors: [], summary: {}, coverage: {}, freshness: {} });
    const { rerender } = render(<OperationResultPreview stdout={stdout} truncated={false}
      expectedVersion="monoatlas.analysis/v2" expectedFingerprint="evidence-1" expectedCommand="check" />);
    expect(screen.getByRole("region", { name: "Structured result" })).toBeVisible();

    rerender(<OperationResultPreview stdout={stdout} truncated={false}
      expectedVersion="monoatlas.analysis/v2" expectedFingerprint="evidence-other" expectedCommand="check" />);
    expect(screen.queryByRole("region", { name: "Structured result" })).not.toBeInTheDocument();
    rerender(<OperationResultPreview stdout={stdout} truncated={false}
      expectedVersion="monoatlas.analysis/v2" expectedFingerprint="evidence-1" expectedCommand="lint" />);
    expect(screen.queryByRole("region", { name: "Structured result" })).not.toBeInTheDocument();
  });

  it("summarizes excluded path selection decisions in Operations output", async () => {
    const user = userEvent.setup();
    render(<OperationResultPreview stdout={JSON.stringify({ inspection: { path: "build/out.js",
      fileSelection: { path: "build/out.js", visible: false, tracked: false, reason: "gitignore", rule: { path: ".gitignore", line: 2, pattern: "build/" } } } })} truncated={false} />);
    await user.click(screen.getByRole("button", { name: "Open result field inspection" }));
    expect(screen.getByText("Excluded · gitignore · untracked")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open result field fileSelection" }));
    expect(screen.getByRole("status")).toHaveTextContent("Excluded · gitignore · untracked");
  });
});
