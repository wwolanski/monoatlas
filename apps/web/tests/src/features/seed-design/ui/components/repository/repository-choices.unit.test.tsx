import { inspectRepositoryModelPath, type RepositoryModelConfig } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createEmptyRepositoryConfig } from "@web/features/seed-design/domain/empty-repository.js";
import { addRepositoryApplication, addRepositoryPackage, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";
import { RepositoryChoices } from "@web/features/seed-design/ui/components/repository/repository-choices.js";

function renderChoices(initial: RepositoryModelConfig, path: string) {
  let config = initial;
  const inspect = () => inspectRepositoryModelPath(config, path);
  const component = () => <RepositoryChoices config={config} inspection={inspect()} onEdit={(update) => { config = update(config); return null; }} />;
  const view = render(component());
  return () => {
    view.rerender(component());
    return { inspection: inspect(), config };
  };
}

describe("portable choices for a selected repository owner", () => {
  it("applies workflow choices to one server module and lets its owner remove them", () => {
    const config = updateRepositoryUnits(addRepositoryApplication(createEmptyRepositoryConfig(), "api", "node-server"), "api", ["orders", "billing"]);
    const refresh = renderChoices(config, "apps/api/src/modules/orders");
    fireEvent.change(screen.getByLabelText("Workflow state"), { target: { value: "true" } });
    expect(refresh().inspection.portableOptions?.current?.extensions["workflow-state"]).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove portable choices" }));
    expect(refresh().inspection.portableOptions?.current).toBeNull();
  });

  it("keeps all comma-separated package source roots when editing library choices", () => {
    const config = addRepositoryPackage(createEmptyRepositoryConfig(), "shared", "browser");
    const refresh = renderChoices(config, "packages/shared");
    fireEvent.blur(screen.getByLabelText("Library source roots"), { target: { value: "lib, src/components" } });
    expect(refresh().inspection.portableOptions?.sourceRoots.current).toEqual(["lib", "src/components"]);
    fireEvent.change(screen.getByLabelText("React bindings"), { target: { value: "true" } });
    expect(refresh().inspection.portableOptions?.current).toMatchObject({ extensions: { react: true }, sourceRoots: ["lib", "src/components"] });
  });

  it("edits a complete optional UI style declaration on the selected application owner", () => {
    const config = updateRepositoryUnits(addRepositoryApplication(createEmptyRepositoryConfig(), "web", "react-client"), "web", ["shell"]);
    const refresh = renderChoices(config, "apps/web/src/features/shell");
    const input = screen.getByLabelText("UI style integrity JSON");
    const declaration = JSON.parse((input as HTMLTextAreaElement).value) as Record<string, unknown>;
    declaration.cascadeConflicts = true;
    fireEvent.change(input, { target: { value: JSON.stringify(declaration, null, 2) } });
    fireEvent.click(screen.getByRole("button", { name: "Save UI style integrity" }));

    const current = refresh();
    const architecture = current.config.applications.web.architecture as unknown as { features: Record<string, { decisions: Record<string, unknown> }> };
    expect(architecture.features.shell.decisions["ui-style-integrity"]).toEqual(declaration);
    expect(current.inspection.owner).toEqual(expect.objectContaining({ kind: "business-unit", applicationId: "web", unitId: "shell" }));
  });
});
