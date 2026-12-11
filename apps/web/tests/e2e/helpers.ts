import { expect } from "@playwright/test";
import { createSeedDesign, projectOwnerArchitecture, readRepositoryDesign as validateRepositoryDesign } from "@monoatlas/analyzer/architecture";

import type { Locator, Page } from "@playwright/test";
import type { ArchitectureInput, ClientTestingOptions, RepositoryDesign, RepositoryModelConfig, SeedDesign, SeedSelection } from "@monoatlas/analyzer/architecture";

export interface ReadRepositoryDesignResult {
  document: RepositoryDesign;
  config: RepositoryModelConfig;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function ownerArchitectureEntries(owner: { architecture: unknown }, key: "features" | "modules"): object {
  const architecture = owner.architecture;
  if (!isRecord(architecture)) {
    throw new Error("Expected an authored owner architecture.");
  }
  const entries = architecture[key];
  if (!isRecord(entries)) {
    throw new Error(`Expected authored architecture.${key}.`);
  }
  return entries;
}

export function readRepositoryDesign(source: string): ReadRepositoryDesignResult {
  const document = JSON.parse(source) as RepositoryDesign;
  expect(document).toMatchObject({
    apiVersion: "monoatlas.repository-design/v2",
    catalogVersion: 1,
    config: expect.any(Object),
  });
  return { document, config: validateRepositoryDesign(document) };
}

export function createActiveClientSeedDesign(config: RepositoryModelConfig, applicationId?: string): SeedDesign {
  const selected = applicationId
    ? [applicationId, config.applications[applicationId]] as const
    : Object.entries(config.applications).find(([, application]) => application.profile.id === "react-client");
  const [id, application] = selected ?? [];
  if (!id || !application || application.profile.id !== "react-client") {
    throw new Error(`Repository design has no React client application${applicationId ? ` "${applicationId}"` : ""}.`);
  }
  const workspace = config.workspaces[application.workspaceId];
  if (!workspace) throw new Error(`React client "${id}" has no declared workspace.`);
  const scaffolding = application.scaffolding as { selection?: SeedSelection } | null;
  const tooling = config.tooling as { paths?: { packages?: string | null } };
  return createSeedDesign({
    featureNames: [...application.units],
    architecture: (application.architecture ?? {}) as ArchitectureInput,
    applications: { [id]: { kind: "react-client", root: workspace.root, testing: application.testing as ClientTestingOptions | null } },
    paths: { packages: tooling.paths?.packages ?? null },
    ...(scaffolding?.selection ? { selection: scaffolding.selection } : {}),
  });
}

export function projectActiveClientSeedArchitecture(design: SeedDesign): ArchitectureInput {
  const { architecture } = projectOwnerArchitecture("react-client", design.architecture);
  return {
    blueprint: architecture.blueprint,
    extensions: architecture.extensions,
    decisions: Object.fromEntries(Object.entries(architecture.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
    features: Object.fromEntries(Object.entries(architecture.features ?? {}).map(([id, feature]) => [id, {
      presets: feature.presets,
      extensions: feature.extensions,
      decisions: Object.fromEntries(Object.entries(feature.decisions).filter((entry): entry is [string, string] => entry[1] !== null)),
    }])),
  };
}

export async function openRepositoryActions(page: Page): Promise<void> {
  const trigger = page.locator('button[aria-label="Repository actions"]');
  if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
}

export async function closeRepositoryActions(page: Page): Promise<void> {
  const trigger = page.locator('button[aria-label="Repository actions"]');
  const exportItem = page.getByRole("menuitem", { name: "Export repository design", exact: true });
  if (await trigger.getAttribute("aria-expanded") === "true") {
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(exportItem).toBeHidden();
  }
}

export async function selectRepositorySeedSettings(page: Page): Promise<void> {
  await page.getByLabel("Active owner", { exact: true }).selectOption({ label: "Repository settings" });
  await page.getByRole("tab", { name: "Seed", exact: true }).click();
}

export function repositoryDesignExportLink(page: Page): Locator {
  return page.getByLabel("Export design JSON", { exact: true });
}

export async function openRepositoryConfiguration(page: Page): Promise<Locator> {
  const editor = page.getByRole("textbox", { name: "Repository configuration", exact: true });
  if (await editor.count() === 0) {
    await openRepositoryActions(page);
    const editItem = page.getByRole("menuitem", { name: "Edit configuration JSON…", exact: true });
    await expect(editItem).toBeVisible();
    await editItem.click();
    await expect(editor).toBeVisible();
  }
  return editor;
}

export async function setSwitchState(page: Page, name: string, enabled: boolean): Promise<void> {
  const toggle = page.getByRole("switch", { name, exact: true });
  const expected = String(enabled);
  if (await toggle.getAttribute("aria-checked") !== expected) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", expected);
}

export async function expandTreePath(page: Page, path: string): Promise<void> {
  const expand = page.getByRole("button", { name: `Expand ${path}`, exact: true });
  if (await expand.count()) await expand.click();
}

export async function collapseTreePath(page: Page, path: string): Promise<void> {
  const collapse = page.getByRole("button", { name: `Collapse ${path}`, exact: true });
  if (await collapse.count()) await collapse.click();
}
