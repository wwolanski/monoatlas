import { inspectRepositoryModelPath, type RepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createEmptyRepositoryConfig } from "@web/features/seed-design/domain/empty-repository.js";
import { addRepositoryApplication, addRepositoryPackage, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";
import { RepositoryChoices } from "@web/features/seed-design/ui/components/repository/repository-choices.js";

function renderChoices(initial: RepositoryModelConfig, path: string) {
  let config = initial;
  const inspect = () => inspectRepositoryModelPath(config, path);
  const component = () => <RepositoryChoices inspection={inspect()} onEdit={(update) => { config = update(config); }} />;
  const view = render(component());
  return () => {
    view.rerender(component());
    return inspect();
  };
}

describe("portable choices for a selected repository owner", () => {
  it("applies workflow choices to one server module and lets its owner remove them", () => {
    const config = updateRepositoryUnits(addRepositoryApplication(createEmptyRepositoryConfig(), "api", "node-server"), "api", ["orders", "billing"]);
    const refresh = renderChoices(config, "apps/api/src/modules/orders");
    fireEvent.change(screen.getByLabelText("Workflow state"), { target: { value: "true" } });
    expect(refresh().portableOptions?.current?.extensions["workflow-state"]).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove portable choices" }));
    expect(refresh().portableOptions?.current).toBeNull();
  });

  it("keeps all comma-separated package source roots when editing library choices", () => {
    const config = addRepositoryPackage(createEmptyRepositoryConfig(), "shared", "browser");
    const refresh = renderChoices(config, "packages/shared");
    fireEvent.blur(screen.getByLabelText("Library source roots"), { target: { value: "lib, src/components" } });
    expect(refresh().portableOptions?.sourceRoots.current).toEqual(["lib", "src/components"]);
    fireEvent.change(screen.getByLabelText("React bindings"), { target: { value: "true" } });
    expect(refresh().portableOptions?.current).toMatchObject({ extensions: { react: true }, sourceRoots: ["lib", "src/components"] });
  });
});
