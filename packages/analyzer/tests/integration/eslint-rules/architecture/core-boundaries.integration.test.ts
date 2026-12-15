/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-core-boundaries
 * @targets package:analyzer
 * @scenario checks presentation dependencies, including type-only and static alternatives: %s
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: checks presentation dependencies, including type-only and static alternatives: %s
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  drainRuleObservations,
  ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE,
} from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { coreBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js";
import { packageRoleContext } from "#src/features/repository/composition/operations/observations.js";
import { packageRoleContexts } from "#src/features/repository/infrastructure/observation/package-context.js";

import { eslintPlugin } from "../eslint-compat.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const paths = { source: "client", features: "client/modules", packages: "packages", tests: "test" };
function file(name: string, code: string) {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, code);
  return filename;
}
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-core-boundaries-"));
  file("client/shared/react-contract.ts", 'export type { ReactNode as View } from "react";');
  file("client/shared/http-contract.ts", 'import type { AxiosResponse } from "axios"; export type { AxiosResponse as Response };');
  file("client/shared/port.ts", "export interface Port { load(): Promise<string> }");
  file("client/modules/billing/domain/value.ts", "export const value = 1;");
  file("packages/core/package.json", JSON.stringify({ name: "@example/core", imports: { "#src/*": "./src/*" } }));
  for (const layer of ["domain", "application", "infrastructure"]) {
    fs.mkdirSync(path.join(root, "packages/core/src", layer), { recursive: true });
  }
  for (const layer of ["model", "use-cases"]) {
    fs.mkdirSync(path.join(root, "packages/core", layer), { recursive: true });
  }
  file("packages/core/src/domain/nested/package.json", JSON.stringify({ name: "@example/core-nested" }));
});
const ruleIds: Record<string, string> = {
  "package-domain-presentation-boundary": "BOUNDARY-011",
  "package-domain-infrastructure-boundary": "BOUNDARY-012",
  "application-presentation-boundary": "BOUNDARY-035",
  "application-transport-boundary": "BOUNDARY-036",
  "core-direct-io": "BOUNDARY-037",
  "application-direct-io": "BOUNDARY-038",
  "domain-process-environment": "BOUNDARY-049",
  "application-process-environment": "BOUNDARY-050",
};

function lint(code: string, location = "client/modules/orders/application/use-cases/action.ts", changes: { architecture?: object | null; paths?: object; packagePolicy?: object; disabledRules?: string[] } = {}) {
  const filename = file(location, code);
  const architecture = changes.architecture === null ? null : {
    version: 2, extensions: { "backend-integration": false }, ...changes.architecture,
  };
  const messages = new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.{js,ts,tsx}"],
    languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    settings: { monoatlas: { root, alias: "~", paths: changes.paths ?? paths, architecture,
      packagePolicy: changes.packagePolicy,
      testing: { client: { layout: "mirrored", root: "test" }, packages: null } } },
    plugins: { local: eslintPlugin(coreBoundaryRules) },
    rules: Object.fromEntries(Object.keys(coreBoundaryRules).map((name) => [
      `local/${name}`,
      changes.disabledRules?.includes(ruleIds[name]) ? "off" : "error",
    ])),
  }], { filename });
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages.map(({ ruleId }) => ruleIds[(ruleId ?? "").replace("local/", "")]);
}

describe("core boundaries use resolved roles and shared dependency facts", () => {
  it.each([
    'import { createElement } from "react";',
    'import type { ReactNode } from "react";',
    'import { type ReactNode, createElement } from "react";',
    'export type { Root } from "react-dom/client";',
    'export { createRoot } from "react-dom/client";',
    'export * from "react/jsx-runtime";',
    'const ui = import("react-dom/server");',
    'const ui = require("react");',
    'type View = import("react").ReactNode;',
    'import ui = require("react");',
    'import { View } from "~/shared/react-contract.js";',
    'import { Dialog } from "@radix-ui/react-dialog";',
    'import { useMachine } from "@xstate/react";',
    'import { Icon } from "lucide-react";',
    'import { Panel } from "react-resizable-panels";',
  ])("checks presentation dependencies, including type-only and static alternatives: %s", (code) => {
    expect(lint(code)).toEqual(["BOUNDARY-035"]);
  });

  it.each(["axios", "axios/unsafe/adapters/http.js", "ky", "firebase/firestore", "@supabase/supabase-js", "@supabase/ssr", "localforage", "idb", "idb/with-async-ittr"])("checks recognized transport/persistence package %s", (name) => {
    expect(lint(`import type { Response } from "${name}";`)).toEqual(["BOUNDARY-036"]);
  });

  it("follows static type re-exports without classifying an independent port as technology", () => {
    expect(lint('import type { Response } from "~/shared/http-contract.js";')).toEqual(["BOUNDARY-036"]);
    expect(lint('import type { Port } from "~/shared/port.js";')).toEqual([]);
  });

  it("resolves package type imports to declaration files and keeps boundary evidence observed", () => {
    file("packages/core/src/domain/model.d.ts", 'export interface Model { value: string }');
    const previous = process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE];
    process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE] = "1";
    drainRuleObservations();
    try {
      expect(lint('import type { Model } from "#src/domain/model.js";', "packages/core/src/domain/value.ts", {
        packagePolicy: { defaultLayout: "layered" },
      })).toEqual([]);
      expect(lint('export { type Model } from "#src/domain/model.js";', "packages/core/src/domain/value.ts", {
        packagePolicy: { defaultLayout: "layered" },
      })).toEqual([]);
      expect(lint('import type Models = require("#src/domain/model.js");', "packages/core/src/domain/value.ts", {
        packagePolicy: { defaultLayout: "layered" },
      })).toEqual([]);
      expect(drainRuleObservations().find((entry) => entry.ruleId === "BOUNDARY-012")).toMatchObject({
        status: "completed",
        scope: { coverage: "observed" },
      });
    } finally {
      if (previous === undefined) delete process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE];
      else process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE] = previous;
      drainRuleObservations();
    }
  });

  it("reports independent obligations once each for the same file", () => {
    expect(lint('import { createElement, Fragment } from "react"; import axios from "axios"; fetch("/orders");')).toEqual([
      "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038",
    ]);
  });

  it.each(["client/modules/orders/domain/value.ts", "client/shared/domain/value.ts", "client/shared/domain/domain.ts", "client/shared/lib/value.ts"])("protects the pure resolved role at %s", (location) => {
    expect(lint('fetch("/orders"); localStorage.getItem("order");', location)).toEqual(["BOUNDARY-037", "BOUNDARY-037"]);
  });

  it("accepts an asynchronous injected capability without requiring a ports directory", () => {
    expect(lint('export async function load(loadOrder) { const order = await loadOrder(); order.count += 1; return order; }')).toEqual([]);
    expect(lint('export async function load(fetch) { return await fetch("orders"); }')).toEqual([]);
  });

  it.each(["infrastructure/adapter.ts", "composition/runtime.ts", "ui/components/view.ts"])("allows adapter/runtime mechanisms outside the core: %s", (location) => {
    expect(lint('import { createElement } from "react"; import axios from "axios"; fetch("/orders");', `client/modules/orders/${location}`)).toEqual([]);
  });

  it.each(["client/shared/runtime/value.ts", "client/app/bootstrap.ts", "packages/tool/domain/value.ts"])("does not expand purity to an unrelated scope: %s", (location) => {
    expect(lint('fetch("/orders");', location)).toEqual([]);
  });

  it("retains the application role with a renamed root, feature path, layer and alias", () => {
    const changes = { paths: { ...paths, source: "apps/storefront/src", features: "apps/storefront/src/areas" },
      architecture: { layers: { domain: "business", application: "operations" } } };
    expect(lint('import type { ReactNode } from "react"; fetch("/orders");', "apps/storefront/src/areas/orders/operations/use-cases/action.ts", changes))
      .toEqual(["BOUNDARY-035", "BOUNDARY-038"]);
    expect(lint('fetch("/orders");', "apps/storefront/src/areas/billing/business/value.ts", changes)).toEqual(["BOUNDARY-037"]);
  });

  it("keeps Query, vanilla Zustand and XState under their specialized integration policies", () => {
    expect(lint('import { QueryClient } from "@tanstack/react-query"; import { createStore } from "zustand/vanilla"; import { setup } from "xstate";')).toEqual([]);
  });

  it("protects application roles owned by an active state module", () => {
    const changes = { architecture: { extensions: { "client-state": true }, decisions: { "state-engine": "zustand" } } };
    expect(lint('import type { ReactNode } from "react"; fetch("/orders");', "client/modules/orders/application/state/store/factory.ts", changes))
      .toEqual(["BOUNDARY-035", "BOUNDARY-038"]);
    expect(lint('import { createStore } from "zustand/vanilla";', "client/modules/orders/application/state/store/factory.ts", changes)).toEqual([]);
  });

  it("does not let per-owner backend choices weaken another owner's core boundary", () => {
    const changes = { architecture: { features: { billing: { extensions: { "backend-integration": true } } } } };
    expect(lint('fetch("/orders");', undefined, changes)).toEqual(["BOUNDARY-038"]);
    expect(lint('fetch("/billing");', "client/modules/billing/application/use-cases/action.ts", changes)).toEqual(["BOUNDARY-038"]);
  });

  it("does not activate new applications when the profile is absent", () => {
    expect(lint('import React from "react"; fetch("/orders"); localStorage.clear();', undefined, { architecture: null })).toEqual([]);
  });

  it.each(["client/modules/orders/application/action.test.ts", "client/modules/orders/application/__tests__/action.ts", "test/features/orders/application/action.ts"])("uses the shared test classification for %s", (location) => {
    expect(lint('import React from "react"; fetch("/orders");', location)).toEqual([]);
  });

  it("resolves package layer roles from active layouts and excludes nested package roots", () => {
    const settings = {
      root,
      paths: { packages: "packages" },
      packagePolicy: {
        defaultLayout: "layered",
        packages: { "packages/core/src/domain/nested": { layout: "flat" } },
      },
    };
    const contexts = packageRoleContexts(settings, root);
    const domain = contexts.find(({ packagePath, role }) => packagePath === "packages/core" && role === "domain");
    expect(domain).toMatchObject({
      owner: "@example/core",
      packagePath: "packages/core",
      path: "packages/core/src/domain",
      role: "domain",
      layout: "layered",
      excludedPaths: ["packages/core/src/domain/nested"],
    });
    expect(packageRoleContext("packages/core/src/domain/model.ts", settings, root)).toMatchObject({
      owner: "@example/core",
      path: "packages/core/src/domain/model.ts",
      role: "domain",
      excludedPaths: ["packages/core/src/domain/nested"],
    });
    expect(packageRoleContext("packages/core/src/domain/nested/model.ts", settings, root)).toBeNull();

    const custom = {
      ...settings,
      packagePolicy: { packages: { "packages/core": { layout: "layered", layers: { domain: "model", application: "use-cases" } } } },
    };
    expect(packageRoleContext("packages/core/model/value.ts", custom, root)).toMatchObject({
      owner: "@example/core", role: "domain", path: "packages/core/model/value.ts", layout: "layered",
    });
    expect(packageRoleContext("packages/core/use-cases/action.ts", custom, root)).toMatchObject({
      owner: "@example/core", role: "application", path: "packages/core/use-cases/action.ts", layout: "layered",
    });

    const auto = { ...settings, packagePolicy: { defaultLayout: "auto", packages: settings.packagePolicy.packages } };
    expect(packageRoleContext("packages/core/src/application/action.ts", auto, root)?.layout).toBe("auto");
    expect(packageRoleContexts({ ...settings, packagePolicy: { defaultLayout: "flat" } }, root)).toEqual([]);
    expect(packageRoleContexts({ ...settings, packagePolicy: {
      defaultLayout: "layered", packages: { "packages/core": { enabled: false } },
    } }, root)).toEqual([]);
  });

  it("enforces the fixed core boundary IDs in resolved package domain and application roles", () => {
    const packagePolicy = { defaultLayout: "layered" };
    expect(lint('process.env.API_URL;', "packages/core/src/domain/value.ts", { packagePolicy })).toEqual(["BOUNDARY-049"]);
    expect(lint('process.env.API_URL;', "packages/core/src/application/action.ts", { packagePolicy })).toEqual(["BOUNDARY-050"]);
    expect(lint('import React from "react";', "packages/core/src/domain/value.ts", { packagePolicy })).toEqual(["BOUNDARY-011"]);
    expect(lint('import React from "react"; fetch("/orders");', "packages/core/src/domain/value.ts", {
      architecture: null, packagePolicy,
    })).toEqual(["BOUNDARY-011", "BOUNDARY-037"]);
    expect(lint('import { useMachine } from "@xstate/react";', "packages/core/src/domain/value.ts", { packagePolicy })).toEqual(["BOUNDARY-011"]);
    expect(lint('import { useMachine } from "@xstate/react/subpath";', "packages/core/src/domain/value.ts", { packagePolicy })).toEqual([]);
    expect(lint('import { useQuery } from "@tanstack/react-query";', "packages/core/src/domain/value.ts", { packagePolicy })).toEqual(["BOUNDARY-012"]);
    expect(lint('import axios from "axios"; fetch("/orders");', "packages/core/src/domain/value.ts", { packagePolicy }))
      .toEqual(["BOUNDARY-012", "BOUNDARY-037"]);
    expect(lint('import type { ReactNode } from "react"; import { openDB } from "idb"; fetch("/orders");',
      "packages/core/src/application/action.ts", { packagePolicy }))
      .toEqual(["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038"]);
    expect(lint('fetch("/orders");', "packages/core/src/domain/value.ts", {
      packagePolicy: { defaultLayout: "auto" },
    })).toEqual(["BOUNDARY-037"]);
    expect(lint('import React from "react"; fetch("/orders");', "packages/core/src/domain/value.ts", {
      packagePolicy: { defaultLayout: "flat" },
    })).toEqual([]);
    expect(lint('import React from "react"; fetch("/orders");', "packages/core/src/domain/value.ts", {
      packagePolicy: { defaultLayout: "layered", packages: { "packages/core": { enabled: false } } },
    })).toEqual([]);
    expect(lint('import React from "react"; fetch("/orders");', "packages/core/src/domain/value.ts", {
      packagePolicy, disabledRules: ["BOUNDARY-011", "BOUNDARY-037"],
    })).toEqual([]);
  });

  it.each([
    ["BOUNDARY-011", "local/package-domain-presentation-boundary", 'import React from "react";'],
    ["BOUNDARY-012", "local/package-domain-infrastructure-boundary", 'import axios from "axios";'],
  ])("records package %s execution under its package-specific executor", (ruleId, executorRule, code) => {
    const previous = process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE];
    process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE] = "1";
    drainRuleObservations();
    try {
      lint(code, "packages/core/src/domain/evidence.ts", {
        packagePolicy: { defaultLayout: "layered" },
      });
      const record = drainRuleObservations().find((entry) => entry.ruleId === ruleId);
      expect(record).toMatchObject({
        ruleId,
        executor: {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: executorRule,
          file: "src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js",
        },
        status: "completed",
        scope: { kind: "paths", coverage: "observed" },
      });
    } finally {
      if (previous === undefined) delete process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE];
      else process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE] = previous;
      drainRuleObservations();
    }
  });
});
