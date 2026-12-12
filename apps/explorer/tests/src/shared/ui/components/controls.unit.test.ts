import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { expect, it, vi } from "vitest";

import { Toggle } from "@explorer/shared/ui/components/controls.js";

it("requests a controlled change from the keyboard", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(createElement(Toggle, { label: "Server cache", checked: false, onChange }));
  await user.tab();
  expect(screen.getByRole("switch", { name: "Server cache" })).toHaveFocus();
  await user.keyboard(" ");
  expect(onChange).toHaveBeenCalledWith(true);
});
