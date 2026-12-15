import type { ClientTestingOptions } from "#src/features/architecture/index.js";
import { resolveClientApplication, resolveClientTesting } from "#src/features/architecture/index.js";
import type { Example, SourceEntry, ClientDesign, TestSubject } from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderSeedModuleImports } from "#src/features/seed/domain/generation/seed-import-order.js";

const json = JSON.stringify;

/** Generated examples are replaceable code, never required filenames. */
export function createClientTestingSeed(
  design: ClientDesign, subjects: readonly TestSubject[], client: ClientTestingOptions = {},
  { startersEnabled = true, examples = [], sourceEntries = [], connectedInventory = false }: { startersEnabled?: boolean; examples?: readonly Example[]; sourceEntries?: readonly SourceEntry[]; connectedInventory?: boolean } = {},
): { plan: ReturnType<typeof resolveClientTesting>; files: Record<string, string>; owners: Record<string, string>; testExamples: Record<string, Example> } {
  const plan = resolveClientTesting(design.paths, client);
  const applicationId = design.applications ? resolveClientApplication(design.applications).id : "client";
  const mirror = (name: string) => `${plan.mirrorRoot}/${name.slice(design.paths.source.length + 1)}`;
  const alias = (name: string) => `@/${name.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  const owners: Record<string, string> = {};
  const testExamples: Record<string, Example> = {};
  const files: Record<string, string> = {
    "vitest.config.js": `import { URL, fileURLToPath } from "node:url";

import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config.js";

export default mergeConfig(viteConfig, defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    environment: ${json(plan.environment)},
    globals: false,
    passWithNoTests: true,
    include: ${json(plan.include)},
    exclude: ${json(plan.exclude)},
    setupFiles: [${json(plan.setupFile)}],
    clearMocks: true,
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    ${plan.coverage === "v8" ? `coverage: {
      provider: "v8",
      include: [${json(`${design.paths.source}/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`)}],
      exclude: ["**/*.d.ts"],
      reporter: ["text", "html", "lcov"],
      reportsDirectory: "coverage/client",
    },` : ""}
  },
}));
`,
    [plan.setupFile]: `import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";

afterEach(() => {
  cleanup();
});
`,
  };
  for (const subject of startersEnabled ? subjects : []) {
    owners[mirror(subject.model).replace(/\.ts$/, ".unit.test.ts")] = subject.owner;
    owners[mirror(subject.component).replace(/\.tsx$/, ".unit.test.tsx")] = subject.owner;
    files[mirror(subject.model).replace(/\.ts$/, ".unit.test.ts")] = `import { expect, test } from "vitest";

import { normalizeName } from ${json(alias(subject.model))};

test("normalizes whitespace while retaining the supplied name", () => {
  expect(normalizeName("  Ada  ")).toBe("Ada");
});

test.each(["", "   "])("rejects an empty name: %j", (name) => {
  expect(() => normalizeName(name)).toThrow("Enter a name.");
});

test("accepts the length boundary and rejects longer names", () => {
  expect(normalizeName("a".repeat(80))).toHaveLength(80);
  expect(() => normalizeName("a".repeat(81))).toThrow("Use 80 characters or fewer.");
});
`;
    const imports = renderSeedModuleImports([
      `import { greet } from ${json(alias(subject.operation))};`,
      `import { GreetingForm } from ${json(alias(subject.component))};`,
      ...(subject.stateScope ? [`import { ${subject.stateScope.exportName} } from ${json(alias(subject.stateScope.path))};`] : []),
    ]);
    const component = "<GreetingForm greet={greet} />";
    const render = subject.stateScope ? `<${subject.stateScope.exportName}>${component}</${subject.stateScope.exportName}>` : component;
    files[mirror(subject.component).replace(/\.tsx$/, ".unit.test.tsx")] = `import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

${imports}

test("validates input, greets the user and recovers after an error", async () => {
  const user = userEvent.setup();
  render(${render});
  await user.click(screen.getByRole("button", { name: "Greet" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.");
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Ada");
  await user.click(screen.getByRole("button", { name: "Greet" }));
  expect(screen.getByRole("status")).toHaveTextContent("Hello, Ada!");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
`;
  }
  for (const example of examples) {
    if (example.id !== "inventory-reservation") continue;
    const source = sourceEntries.find((entry) => entry.nodeId === "feature.example.inventory-reservation.reserve-stock" &&
      entry.owner === example.owner);
    const composition = sourceEntries.find((entry) => entry.nodeId === "feature.example.inventory-reservation.composition" &&
      entry.owner === example.owner) ?? (connectedInventory ? {
      path: `${design.paths.source}/features/${example.owner}/composition/stock-reservation.tsx`,
    } : null);
    if (!source) throw new TypeError(`Inventory reservation tests cannot resolve the selected domain example for ${example.owner}.`);
    const sourceRelativePath = source.path.startsWith(`${design.paths.source}/`)
      ? source.path.slice(design.paths.source.length + 1)
      : null;
    const sourceDirectory = sourceRelativePath?.slice(0, sourceRelativePath.lastIndexOf("/"));
    if (!sourceDirectory || sourceDirectory === sourceRelativePath) {
      throw new TypeError(`Inventory reservation tests cannot mirror the declared domain source path ${source.path}.`);
    }
    const path = `${plan.mirrorRoot}/${sourceDirectory}/_inventory-reservation.example.unit.test.ts`;
    owners[path] = example.owner;
    testExamples[path] = example;
    files[path] = `/*
 * @scenario-id inventory-stock-reservation
 * @targets application:${applicationId}
 * @scenario Rezerwacja zmniejsza stan magazynowy i odrzuca niedostępne sztuki.
 * @flow Stan początkowy → rezerwacja → pozostały stan.
 * @expect Stan zmniejsza się o żądaną ilość, a nadmiarowa rezerwacja kończy się błędem.
 */
import { expect, test } from "vitest";

import { reserveStock } from ${json(alias(source.path))};

test("reserves stock available for an item", () => {
  expect(reserveStock(24, 3)).toBe(21);
});

test("rejects a reservation larger than the available stock", () => {
  expect(() => reserveStock(24, 25)).toThrow("requested stock exceeds availability");
});

test("rejects a non-positive quantity", () => {
  expect(() => reserveStock(24, 0)).toThrow("requested must be a positive integer");
});
`;
    if (composition) {
      const componentPath = `${plan.mirrorRoot}/features/${example.owner}/composition/_stock-reservation.example.unit.test.tsx`;
      owners[componentPath] = example.owner;
      testExamples[componentPath] = example;
      files[componentPath] = connectedInventory ? `/*
 * @scenario-id inventory-stock-client-api
 * @targets application:${applicationId}
 * @scenario Inventory UI pobiera stan i rezerwuje sztuki przez kontrakt API.
 * @flow GET dostępności → POST rezerwacji → odpowiedź API → odświeżony stan widoku.
 * @expect UI wysyła żądanie z ilością i renderuje stan zwrócony przez serwer.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { StockReservationScreen } from ${json(alias(composition.path))};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

test("loads availability and posts the requested quantity", async () => {
  fetchMock
    .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ sku: "SKU-001", available: 24 }) } as Response)
    .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ sku: "SKU-001", reserved: 4, available: 20 }) } as Response);
  const user = userEvent.setup();
  render(<StockReservationScreen />);

  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("SKU-001: 24 available"));
  await user.clear(screen.getByRole("spinbutton", { name: "Quantity to reserve" }));
  await user.type(screen.getByRole("spinbutton", { name: "Quantity to reserve" }), "4");
  await user.click(screen.getByRole("button", { name: "Reserve stock" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("SKU-001: 20 available. 4 units reserved. 20 remain."));
  expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/v1/inventory/SKU-001/availability", expect.objectContaining({
    headers: expect.any(Headers),
  }));
  expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/v1/inventory/reservations", expect.objectContaining({
    method: "POST",
    headers: expect.any(Headers),
    body: JSON.stringify({ sku: "SKU-001", quantity: 4 }),
  }));
  expect(fetchMock.mock.calls[1][1]?.headers).toBeInstanceOf(Headers);
  expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get("content-type")).toBe("application/json");
});
` : `/*
 * @scenario-id inventory-stock-client-memory
 * @targets application:${applicationId}
 * @scenario Inventory UI zmniejsza stan po poprawnej rezerwacji.
 * @flow Stan początkowy → wpisanie ilości → rezerwacja → pozostały stan.
 * @expect Widok pokazuje rezerwację i nową liczbę dostępnych sztuk.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { StockReservationScreen } from ${json(alias(composition.path))};

test("reduces local availability after a reservation", async () => {
  const user = userEvent.setup();
  render(<StockReservationScreen />);
  await user.click(screen.getByRole("button", { name: "Reserve stock" }));
  expect(screen.getByRole("status")).toHaveTextContent("1 units reserved. 23 remain.");
});
`;
    }
  }
  return { plan, files, owners, testExamples };
}
