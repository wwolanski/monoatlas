import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";

import { TestingListField } from "@web/features/seed-design/ui/components/repository/testing-list-field.js";

it("preserves row identity through edits, removal, addition and multiline paste", () => {
  function Editor() {
    const [values, setValues] = useState(["one", "two", "three"]);
    return <TestingListField label="Patterns" value={values} onChange={setValues} />;
  }
  render(<Editor />);
  const third = screen.getByRole("textbox", { name: "Patterns 3" });
  fireEvent.change(third, { target: { value: "third" } });
  expect(screen.getByRole("textbox", { name: "Patterns 3" })).toBe(third);
  fireEvent.click(screen.getByRole("button", { name: "Remove patterns 1" }));
  expect(screen.getByRole("textbox", { name: "Patterns 2" })).toBe(third);
  fireEvent.click(screen.getByRole("button", { name: "Add patterns" }));
  expect(screen.getByRole("textbox", { name: "Patterns 3" })).toHaveFocus();
  fireEvent.paste(screen.getByRole("textbox", { name: "Patterns 1" }), { clipboardData: { getData: () => "a\nb" } });
  expect(screen.getByRole("textbox", { name: "Patterns 3" })).toBe(third);
});

it("reconciles external replacements without reassigning surviving rows", () => {
  const view = render(<TestingListField label="Patterns" value={["one", "two", "three"]} onChange={() => {}} />);
  const two = screen.getByRole("textbox", { name: "Patterns 2" });
  const three = screen.getByRole("textbox", { name: "Patterns 3" });
  view.rerender(<TestingListField label="Patterns" value={["two", "three"]} onChange={() => {}} />);
  expect(screen.getByRole("textbox", { name: "Patterns 1" })).toBe(two);
  expect(screen.getByRole("textbox", { name: "Patterns 2" })).toBe(three);
  view.rerender(<TestingListField label="Patterns" value={["new", "two", "three"]} onChange={() => {}} />);
  expect(screen.getByRole("textbox", { name: "Patterns 2" })).toBe(two);
  expect(screen.getByRole("textbox", { name: "Patterns 3" })).toBe(three);
  view.rerender(<TestingListField label="Patterns" value={["three", "two", "three"]} onChange={() => {}} />);
  expect(screen.getAllByDisplayValue("three")).toHaveLength(2);
  expect(screen.getByRole("textbox", { name: "Patterns 2" })).toBe(two);
});
