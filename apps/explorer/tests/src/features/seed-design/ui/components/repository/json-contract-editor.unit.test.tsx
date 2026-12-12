import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { JsonContractEditor } from "@explorer/features/seed-design/ui/components/repository/json-contract-editor.js";

describe("JSON contract editor external updates", () => {
  it("updates pristine text when the canonical value changes", () => {
    const { rerender } = render(<JsonContractEditor label="Application contract" value={{ mode: "before" }} onSave={vi.fn()} />);
    const textarea = screen.getByRole("textbox", { name: "Application contract" });
    expect(textarea).toHaveValue('{\n  "mode": "before"\n}');

    rerender(<JsonContractEditor label="Application contract" value={{ mode: "after" }} onSave={vi.fn()} />);

    expect(textarea).toHaveValue('{\n  "mode": "after"\n}');
  });

  it("keeps a dirty draft and blocks stale saving until the user reloads", () => {
    const save = vi.fn();
    const { rerender } = render(<JsonContractEditor label="Rule controls" value={{ enabled: true }} onSave={save} />);
    const textarea = screen.getByRole("textbox", { name: "Rule controls" });
    fireEvent.change(textarea, { target: { value: '{\n  "enabled": false\n}' } });

    rerender(<JsonContractEditor label="Rule controls" value={{ enabled: true, severity: "warning" }} onSave={save} />);

    expect(textarea).toHaveValue('{\n  "enabled": false\n}');
    expect(screen.getByRole("alert")).toHaveTextContent("The contract changed elsewhere");
    const saveButton = screen.getByRole("button", { name: "Save rule controls" });
    expect(saveButton).toBeDisabled();
    fireEvent.click(saveButton);
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reload contract" }));
    expect(textarea).toHaveValue('{\n  "enabled": true,\n  "severity": "warning"\n}');
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(saveButton);
    expect(save).toHaveBeenCalledWith({ enabled: true, severity: "warning" });
  });
});
