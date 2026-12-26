import { Theme } from "@radix-ui/themes";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";

import { RuleInspector } from "@web/features/explorer/ui/components/rule-inspector.js";

it("explains the profiles, checks and recognition limits for API-001", async () => {
  const user = userEvent.setup();
  render(<RuleInspector code="API-001" nodes={[]} />, { wrapper: Theme });
  expect(screen.getByRole("heading", { name: "Global qualification" })).toBeVisible();
  await user.click(screen.getByText("Possible profiles"));
  expect(screen.getByText("Client, Server, Packages")).toBeVisible();
  await user.click(screen.getByText("Required checks and recognition limits"));
  expect(screen.getByText("server-architecture")).toBeVisible();
  expect(screen.getByText(/Dynamic registration and runtime-generated dependencies/)).toBeVisible();
});
