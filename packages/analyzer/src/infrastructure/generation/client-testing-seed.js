import { resolveClientTesting } from "#src/domain/architecture/client-testing.js";
import { renderSeedModuleImports } from "#src/infrastructure/generation/seed-import-order.js";

const json = JSON.stringify;

/** Generated examples are replaceable code, never required filenames. */
export function createClientTestingSeed(design, subjects, client = {}, { startersEnabled = true } = {}) {
  const plan = resolveClientTesting(design.paths, client);
  const mirror = (name) => `${plan.mirrorRoot}/${name.slice(design.paths.source.length + 1)}`;
  const alias = (name) => `@/${name.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  const owners = {};
  const files = {
    "vitest.config.js": `import { URL, fileURLToPath } from "node:url";

import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config.js";

export default mergeConfig(viteConfig, defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    environment: ${json(plan.environment)},
    globals: false,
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
  return { plan, files, owners };
}
