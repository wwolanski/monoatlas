import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createSeedDocument, projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { RepositoryModelEditor } from "@web/features/seed-design/ui/components/configuration/repository-model-editor.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

describe("RepositoryModelEditor", () => {
  it("opens the canonical one-application configuration, inspects paths, and exports a validated design", () => {
    const project = projectSeedDesign(createSeedDocument()).project;
    render(<RepositoryModelEditor project={project} />);

    fireEvent.click(screen.getByText("Repository ownership"));
    const textArea = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Repository configuration" });
    const config: unknown = JSON.parse(textArea.value);
    if (!isRecord(config) || !isRecord(config.applications) || !isRecord(config.workspaces)) {
      throw new TypeError("Repository configuration must contain application and workspace records.");
    }
    expect(config).not.toHaveProperty("configVersion");
    expect(Object.keys(config.applications)).toHaveLength(1);
    expect(config.workspaces.client).toMatchObject({ root: "client", manifest: "client/package.json" });
    expect(config.applications.client).toMatchObject({ profile: { id: "react-client" } });
    expect(screen.getByText(/Valid repository model/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Export repository design" }).getAttribute("download")).toBe("repository-design.json");

    fireEvent.change(screen.getByLabelText("Repository inspection path"), { target: { value: "client/src" } });
    expect(JSON.parse(screen.getByTestId("repository-model-inspection").textContent ?? "{}")).toMatchObject({
      apiVersion: "repoatlas.repository-path-inspection/v1",
      analysis: { status: "not-run" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add server" }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Repository configuration" }).value).toContain("node-server");
  });
});
