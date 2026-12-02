import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { PackageTestingSettings, TestingTooling } from "@web/features/seed-design/ui/components/repository/testing-tooling.js";

import type { PackageTestingOptions, RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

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

    fireEvent.change(screen.getByRole("textbox", { name: /Fixture, mock, and support patterns/ }), {
      target: { value: "**/fixtures/**/*.json\n**/__mocks__/**/*.ts" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save discovery patterns" }));
    expect((config.tooling as TestTooling).testing.supportPatterns).toEqual(["**/fixtures/**/*.json", "**/__mocks__/**/*.ts"]);

    fireEvent.change(screen.getByRole("textbox", { name: /Package path/ }), { target: { value: "packages/money" } });
    fireEvent.click(screen.getByRole("button", { name: "Add package settings" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Test environment" }), { target: { value: "jsdom" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Coverage" }), { target: { value: "none" } });
    fireEvent.click(screen.getByRole("button", { name: "Save package test settings" }));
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
    fireEvent.change(screen.getByRole("textbox", { name: /Package path/ }), { target: { value: "packages/../outside" } });
    fireEvent.click(screen.getByRole("button", { name: "Add package settings" }));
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
