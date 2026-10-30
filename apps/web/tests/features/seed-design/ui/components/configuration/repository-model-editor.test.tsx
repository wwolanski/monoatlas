import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createSeedDocument, projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { RepositoryModelEditor } from "@web/features/seed-design/ui/components/configuration/repository-model-editor.js";

describe("RepositoryModelEditor", () => {
  it("proposes a local ownership draft, inspects paths, and exports a validated design", () => {
    const project = projectSeedDesign(createSeedDocument()).project;
    render(<RepositoryModelEditor project={project} />);

    fireEvent.click(screen.getByText("Repository ownership"));
    expect(screen.getByLabelText("Repository configuration")).toBeTruthy();
    expect(screen.getByText(/Valid repository model/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Export repository design" }).getAttribute("download")).toBe("repository-design.json");

    fireEvent.change(screen.getByLabelText("Repository inspection path"), { target: { value: "client/src" } });
    expect(JSON.parse(screen.getByTestId("repository-model-inspection").textContent ?? "{}")).toMatchObject({
      apiVersion: "repoatlas.repository-path-inspection/v1",
      analysis: { status: "not-run" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add server" }));
    expect((screen.getByLabelText("Repository configuration")).value).toContain("node-server");
  });
});
