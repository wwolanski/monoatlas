/*
 * @scenario-id monoatlas-ui-contract-include-origin
 * @targets package:analyzer
 * @scenario preserves the actual configuration origin of included UI contracts
 * @flow Author an owner declaration in nested YAML includes and inspect its UI contract.
 * @expect The resolved contract identifies the defining fragment and path.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import { inspectRepositoryPath } from "#src/features/inspection/composition/inspection.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

describe("included UI contract provenance", () => {
  it("reports the fragment holding the declaration and its path within that fragment", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-origin-"));
    try {
      const config = repositoryModelConfig({ apps: [{ id: "web", workspaceId: "web", root: "apps/web", units: [] }], servers: [], packages: [], unmanaged: [] });
      const authored = authorRepositoryConfiguration(config);
      Object.assign(authored.applications.web.architecture.decisions, { "ui-dom-contracts": "UI_FRAGMENT" });
      const { applications, ...rest } = authored;
      const ui = { enforce: { readAttributes: false, readCustomProperties: false, readContainers: false, writeAttributes: false, writeCustomProperties: false, writeContainers: false }, definitions: "DEFINITIONS_FRAGMENT", external: [] };
      const definitions = [{ kind: "attribute", name: "data-pane", paths: ["src"], visibility: "public", affects: [], consumers: [], writers: [], values: [] }];
      fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), `${stringify(rest)}applications: !include config/apps.yaml\n`);
      fs.writeFileSync(path.join(root, ".monoatlas/config/apps.yaml"), stringify(applications).replace("ui-dom-contracts: UI_FRAGMENT", "ui-dom-contracts: !include config/ui.yaml"));
      fs.writeFileSync(path.join(root, ".monoatlas/config/ui.yaml"), stringify(ui).replace("definitions: DEFINITIONS_FRAGMENT", "definitions: !include config/definitions.yaml"));
      fs.writeFileSync(path.join(root, ".monoatlas/config/definitions.yaml"), stringify(definitions));
      const result = inspectRepositoryPath({ root, target: "apps/web/src/View.tsx" });
      expect(result.uiContracts).toEqual([expect.objectContaining({ name: "data-pane", origin: expect.objectContaining({ owner: "application:web", id: "ui-dom-contracts", file: ".monoatlas/config/definitions.yaml", path: [0] }) })]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
