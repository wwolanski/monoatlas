import { Theme } from "@radix-ui/themes";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { TestingEvidencePanel } from "@web/features/test-system/ui/components/testing-evidence-panel.js";

async function upload(file: File) {
  const user = userEvent.setup();
  render(<TestingEvidencePanel />, { wrapper: Theme });
  await user.click(screen.getByRole("button", { name: "Testing report" }));
  await user.upload(screen.getByLabelText("MonoAtlas testing JSON report"), file);
}

async function openReport(report: object) {
  const source = JSON.stringify(report);
  const file = new File([source], "report.json", { type: "application/json" });
  // jsdom's File lacks Blob.text().
  Object.defineProperty(file, "text", { value: () => Promise.resolve(source) });
  await upload(file);
  const link = await screen.findByRole<HTMLAnchorElement>("link", { name: "Open this operation in the testing workspace" });
  return new URL(link.href);
}

describe("testing report uploads", () => {
  it("previews discovered files and links the selected suite and variant", async () => {
    const url = await openReport({
      apiVersion: "monoatlas.test-discovery/v1", status: "discovered",
      suiteId: "orders-unit", variantId: "node", selectedFiles: ["tests/orders.unit.test.js"],
    });
    expect(screen.getByText(/test execution was not requested/)).toBeVisible();
    expect(screen.getByRole("list", { name: "Selected test files" })).toHaveTextContent("tests/orders.unit.test.js");
    expect(url.pathname).toBe("/operations");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      command: "tests", topic: "discover", format: "json", suite: "orders-unit", variant: "node",
    });
  });

  it("rejects oversized reports before reading the file", async () => {
    const file = new File([], "large.json", { type: "application/json" });
    const read = vi.fn();
    Object.defineProperties(file, { size: { value: 5 * 1024 * 1024 + 1 }, text: { value: read } });
    await upload(file);
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a report smaller than 5 MB");
    expect(read).not.toHaveBeenCalled();
  });

  it("links imported evidence to the import operation", async () => {
    const evidencePath = ".monoatlas/evidence/run.json";
    const url = await openReport({ apiVersion: "monoatlas.test-import/v1", status: "recorded", evidencePath });
    expect(url.pathname).toBe("/operations");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      command: "tests", topic: "import", format: "json", evidence: evidencePath,
    });
  });

  it("shows unknown operation errors and falls back to inspection", async () => {
    const url = await openReport({
      apiVersion: "monoatlas.test-operation/v1", operation: "future-operation", status: "unknown",
      errors: [{ code: "UNKNOWN", message: "Operation is not known to this version." }],
    });
    expect(screen.getByText(/future-operation reports unknown; uploaded result is unverified/)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Operation is not known to this version.");
    expect(url.pathname).toBe("/operations");
    expect(Object.fromEntries(url.searchParams)).toEqual({ command: "tests", topic: "inspect", format: "json" });
  });
});
