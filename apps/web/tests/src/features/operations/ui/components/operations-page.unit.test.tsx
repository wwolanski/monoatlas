import { Theme } from "@radix-ui/themes";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { OperationsPage } from "@web/features/operations/ui/components/operations-page.js";

const originalUrl = window.location.href;
afterEach(() => window.history.replaceState(null, "", originalUrl));

async function openTestingOperation(query: string) {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "/operations?command=tests&format=json&" + query);
  render(<OperationsPage
    readSeedPreview={() => ""}
    renderWorkspace={({ children }) => <>{children}</>}
    runner={{
      workspace: () => Promise.resolve({ root: "/repo", label: "repo" }),
      restore: () => Promise.resolve(null),
      forget: vi.fn(), start: vi.fn(), status: vi.fn(), history: vi.fn(), cancel: vi.fn(), output: vi.fn(),
    }}
  />, { wrapper: Theme });
  await user.click(screen.getByText(/^More options/));
}

it("fills the discovery form from a testing report link", async () => {
  await openTestingOperation("topic=discover&suite=orders-unit&variant=node");
  expect(screen.getByRole("combobox", { name: "Testing operation" })).toHaveValue("discover");
  expect(screen.getByRole("textbox", { name: "--suite" })).toHaveValue("orders-unit");
  expect(screen.getByRole("textbox", { name: "--variant" })).toHaveValue("node");
});

it("fills the import form with the decoded evidence path", async () => {
  await openTestingOperation("topic=import&evidence=.monoatlas%2Fevidence%2Frun.json");
  expect(screen.getByRole("combobox", { name: "Testing operation" })).toHaveValue("import");
  expect(screen.getByRole("textbox", { name: "--evidence" })).toHaveValue(".monoatlas/evidence/run.json");
});
