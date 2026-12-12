import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { PackageTestingSettings, TestingTooling } from "@explorer/features/seed-design/ui/components/repository/testing-tooling.js";

import type { PackageTestingOptions, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

type TestTooling = { paths: { packages: string | null }; testing: { supportPatterns: string[]; packages: Required<PackageTestingOptions>[] | null } };

describe("repository test tooling", () => {
  it("edits fixture and mock discovery patterns and package test settings", () => {
    let config = createSeedDesignStore().getState().repository.config;
    const tooling = config.tooling as TestTooling;
    config = { ...config, tooling: { ...tooling, paths: { ...tooling.paths, packages: "packages" } } };
    const onEdit = vi.fn((update: (current: RepositoryModelConfig) => RepositoryModelConfig) => {
      config = update(config);
      return null;
    });
    const view = render(<TestingTooling config={config} onEdit={onEdit} />);

    expect(screen.getByText("Unit and workspace test files")).toBeInTheDocument();
    expect(screen.getByText("Fixtures and support").closest("details")).not.toHaveAttribute("open");
    fireEvent.click(screen.getByText("Fixtures and support"));
    fireEvent.change(screen.getByRole("textbox", { name: "Fixture, mock, and support patterns 1" }), {
      target: { value: "**/fixtures/**/*.json" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add fixture, mock, and support patterns" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Fixture, mock, and support patterns 2" }), {
      target: { value: "**/__mocks__/**/*.ts" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save patterns" }));
    expect((config.tooling as TestTooling).testing.supportPatterns).toEqual(["**/fixtures/**/*.json", "**/__mocks__/**/*.ts"]);

    fireEvent.click(screen.getByRole("button", { name: "Package test settings" }));
    fireEvent.change(screen.getByRole("textbox", { name: /New package path/ }), { target: { value: "packages/money" } });
    fireEvent.click(screen.getByRole("button", { name: "Add package" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Test environment" }), { target: { value: "jsdom" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Coverage" }), { target: { value: "none" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package settings" }));
    expect((config.tooling as TestTooling).testing.packages).toEqual([{ path: "packages/money", source: "src", tests: "tests", environment: "jsdom", coverage: "none" }]);

    view.rerender(<TestingTooling config={config} onEdit={onEdit} />);
    expect(screen.getByRole("combobox", { name: "Test environment" })).toHaveValue("jsdom");
    expect(screen.getByRole("combobox", { name: "Coverage" })).toHaveValue("none");
  });

  it("keeps invalid package paths in the editor without throwing", () => {
    const seedConfig = createSeedDesignStore().getState().repository.config;
    const tooling = seedConfig.tooling as TestTooling;
    const config = { ...seedConfig, tooling: { ...tooling, paths: { ...tooling.paths, packages: "packages" } } };
    const onEdit = vi.fn(() => null);
    render(<TestingTooling config={config} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "Package test settings" }));
    fireEvent.change(screen.getByRole("textbox", { name: /New package path/ }), { target: { value: "packages/../outside" } });
    fireEvent.click(screen.getByRole("button", { name: "Add package" }));
    expect(screen.getByRole("status")).toHaveTextContent("normalized repository-relative directory");
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("edits one package test entry from the selected package scope", () => {
    let config = createSeedDesignStore().getState().repository.config;
    const tooling = config.tooling as TestTooling;
    config = { ...config, tooling: { ...tooling, paths: { ...tooling.paths, packages: "packages" }, testing: {
      ...tooling.testing, packages: [{ path: "packages/money", source: "src", tests: "tests", environment: "node", coverage: "v8" },
        { path: "packages/http", source: "src", tests: "specs", environment: "jsdom", coverage: "none" }],
    } } };
    const onEdit = vi.fn((update: (current: RepositoryModelConfig) => RepositoryModelConfig) => {
      config = update(config);
      return null;
    });
    render(<PackageTestingSettings config={config} packagePath="packages/money" onEdit={onEdit} />);

    fireEvent.change(screen.getByRole("combobox", { name: "Test environment" }), { target: { value: "jsdom" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package test settings" }));
    expect((config.tooling as TestTooling).testing.packages).toEqual([
      { path: "packages/money", source: "src", tests: "tests", environment: "jsdom", coverage: "v8" },
      { path: "packages/http", source: "src", tests: "specs", environment: "jsdom", coverage: "none" },
    ]);
  });
});
