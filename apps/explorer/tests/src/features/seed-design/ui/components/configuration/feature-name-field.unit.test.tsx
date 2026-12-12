import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FeatureNameField } from "@explorer/features/seed-design/ui/components/configuration/feature-name-field.js";

describe("feature name updates", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("shows each keystroke and projects the settled value once", () => {
    vi.useFakeTimers();
    const commit = vi.fn();
    render(<FeatureNameField value="order" onCommit={commit} invalid={false} />);
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "ord" } });
    fireEvent.change(field, { target: { value: "orders" } });
    expect(field).toHaveValue("orders");
    expect(commit).not.toHaveBeenCalled();
    act(() => { vi.runAllTimers(); });
    expect(commit.mock.calls).toEqual([["orders"]]);
  });

  it.each(["blur", "Enter", "pagehide"])("flushes the pending value on %s before the timer runs", (event) => {
    vi.useFakeTimers();
    const commit = vi.fn();
    render(<FeatureNameField value="client" onCommit={commit} invalid={false} />);
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "storefront" } });
    if (event === "blur") fireEvent.blur(field);
    else if (event === "Enter") fireEvent.keyDown(field, { key: "Enter" });
    else fireEvent(window, new Event("pagehide"));
    expect(commit.mock.calls).toEqual([["storefront"]]);
    act(() => { vi.runAllTimers(); });
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("discards an old draft when the owner value changes", () => {
    vi.useFakeTimers();
    const commit = vi.fn();
    const { rerender } = render(<FeatureNameField value="client" onCommit={commit} invalid={false} />);
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "store" } });
    rerender(<FeatureNameField value="admin" onCommit={commit} invalid={false} />);
    expect(field).toHaveValue("admin");
    act(() => { vi.runAllTimers(); });
    expect(commit).not.toHaveBeenCalled();
  });

  it("commits to the current feature before a scope control changes", () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    render(<>
      <FeatureNameField value="orders" onCommit={(name) => calls.push(name)} invalid={false} />
      <select aria-label="Owner" defaultValue="client" onChange={() => calls.push("switch owner")}>
        <option>client</option><option>server</option>
      </select>
    </>);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "billing" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "server" } });
    expect(calls).toEqual(["billing", "switch owner"]);
  });
});
