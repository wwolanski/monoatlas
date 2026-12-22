import fs from "node:fs";
import path from "node:path";
import { repositoryModelConfig } from "./repository-model.mjs";

const write = (root, name, content) => {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
};

export const uiPolicyIds = [
  "STYLE-007", "STYLE-008", "STYLE-009", "STYLE-010", "STYLE-011", "STYLE-012", "STYLE-013", "STYLE-014",
  "STYLE-015", "STYLE-016", "STYLE-017", "BOUNDARY-074", "BOUNDARY-075", "TYPESCRIPT-008",
];

export function createUiPolicyConsumer(root, {
  optIn = true, authorRepositoryConfiguration, createPortableArchitecture, existingRuleIds = [],
} = {}) {
  const config = repositoryModelConfig({
    apps: [
      { id: "web", workspaceId: "web", root: "apps/web", units: ["orders"] },
      { id: "companion", workspaceId: "companion", root: "apps/companion", units: ["orders"] },
    ],
    packages: [
      { id: "library-ui", workspaceId: "library-ui", root: "packages/library-ui", name: "@sample/library-ui", capabilities: ["browser"] },
      { id: "app-shell", workspaceId: "app-shell", root: "packages/app-shell", name: "@sample/app-shell", capabilities: ["browser"] },
    ],
    servers: [], unmanaged: [],
  });
  config.tooling.tools.knip.enabled = false;
  config.tooling.tools.typecheck.enabled = false;
  for (const id of existingRuleIds) config.tooling.rules[id] = false;
  config.tooling.typescript.manifest = ["apps/*/src/**/*.ts", "apps/*/src/**/*.tsx", "packages/*/src/**/*.ts", "packages/*/src/**/*.tsx"];
  config.tooling.typescript.defaultProjectFiles = [];
  config.tooling.typescript.projects = ["apps/web/tsconfig.json", "apps/companion/tsconfig.json", "packages/library-ui/tsconfig.json", "packages/app-shell/tsconfig.json"];
  config.tooling.typescript.lintProject = "apps/web/tsconfig.json";
  config.tooling.tools.typecheck.projects = ["apps/web/tsconfig.json"];

  const integrity = {
    moduleExports: { semantics: "css-modules", exportConvention: "as-is", importBindings: "default" },
    customProperties: { styleSources: [{ owner: "package:app-shell", paths: ["src/theme.css"] }], externalSupplies: [] },
    behavioralSelectors: true, unusedPrivateExports: true, cascadeConflicts: true, inventoryAudit: true,
  };
  const contract = (kind, name) => ({
    kind, name, paths: ["src/app"], visibility: "private",
    affects: [{ owner: "business-unit:web:orders", paths: ["ui"] }], consumers: [], writers: [], values: [],
  });
  const dom = {
    enforce: {
      readAttributes: false, readCustomProperties: false, readContainers: false,
      writeAttributes: false, writeCustomProperties: false, writeContainers: false,
    },
    definitions: [
      contract("attribute", "data-toolbar-group"),
      contract("custom-property", "--toolbar-token"),
      contract("container", "toolbar-shell"),
    ],
    external: [],
  };
  const featureDecisions = {
    "ui-style-integrity": integrity,
    "ui-dom-contracts": {
      enforce: {
        readAttributes: true, readCustomProperties: true, readContainers: true,
        writeAttributes: true, writeCustomProperties: true, writeContainers: true,
      }, definitions: [], external: [],
    },
    "typed-switch-exhaustiveness": true,
  };
  if (optIn) {
    config.applications.web.architecture.decisions["ui-dom-contracts"] = dom;
    config.applications.web.architecture.features.orders.decisions = {
      ...config.applications.web.architecture.features.orders.decisions,
      ...featureDecisions,
    };
    config.applications.web.architecture.decisions["ui-presentation-policy"] = {
      affects: [{ owner: "business-unit:web:orders", paths: ["ui"] }],
      signals: [{
        source: { kind: "global", name: "matchMedia" }, operation: "call", firstArgument: null,
        allowed: [{ owner: "application:web", paths: ["src/app/use-presentation.ts"] }],
      }],
    };
    config.applications.web.architecture.decisions["ui-host-preferences"] = {
      affects: [{ owner: "business-unit:web:orders", paths: ["ui"] }],
      keys: [{ match: { kind: "exact", value: "sample:web:entry-layout" },
        allowed: [{ owner: "application:web", paths: ["src/app/layout"] }] }],
      sinks: [{ source: { kind: "web-storage", method: "getItem" }, argument: 0, propertyPath: [] }],
    };
    config.applications.web.rules = Object.fromEntries(uiPolicyIds.map((id) => [id, {
      enabled: true, severity: null, exceptions: [], options: {},
    }]));
  }

  write(root, ".monoatlas/config.yaml", JSON.stringify(config, null, 2));
  write(root, "package.json", JSON.stringify({
    name: "ui-presentation-policy-fixture", private: true, type: "module",
    workspaces: ["apps/web", "apps/companion", "packages/library-ui", "packages/app-shell"],
  }));
  for (const appId of ["web", "companion"]) {
    const alias = "@/";
    write(root, `apps/${appId}/package.json`, JSON.stringify({ name: `@sample/${appId}`, private: true, type: "module",
      dependencies: {
        react: "^19.0.0", "react-dom": "^19.0.0",
        ...(appId === "web" ? { "@sample/library-ui": "*", "@sample/app-shell": "*" } : {}),
      } }));
    config.applications[appId].rules = {
      "IMPORT-001": { enabled: true, severity: null, exceptions: [], options: {} },
      "IMPORT-002": { enabled: true, severity: null, exceptions: [], options: {
        canonicalAlias: alias, relativePolicy: "allow-within-module",
      } },
    };
    write(root, `apps/${appId}/tsconfig.json`, JSON.stringify({ compilerOptions: {
      baseUrl: ".", paths: {
        "@sample/library-ui/*": ["../../packages/library-ui/src/features/components/ui/*"],
        "@sample/app-shell/*": ["../../packages/app-shell/src/*"], "@/*": ["./src/*"],
      },
      module: "ESNext", moduleResolution: "bundler", target: "ESNext", jsx: "preserve", noEmit: true,
      strict: true, skipLibCheck: true, types: [],
    }, include: ["src/**/*.ts", "src/**/*.tsx", "src/**/*.d.ts"] }));
    write(root, `apps/${appId}/src/shared/ui/css-modules.d.ts`, [
      'declare module "*.module.css" { const classes: Record<string, string>; export default classes; }',
      'declare module "*.css" { const stylesheet: string; export default stylesheet; }',
      "declare namespace JSX { type Element = object; interface IntrinsicElements { [name: string]: Record<string, unknown> } }",
      "",
    ].join("\n"));
    write(root, `apps/${appId}/src/features/orders/index.ts`, `export const ${appId}Orders = true;\n`);
    write(root, `apps/${appId}/src/app/main.ts`, [
      ...(appId === "web" ? ['import "@sample/app-shell/theme.css";', ""] : []),
      'import "@/shared/ui/styles/globals.css";',
      "export {};",
      "",
    ].join("\n"));
    write(root, `apps/${appId}/src/app/layout/host-layout.ts`, 'export const hostLayout = localStorage.getItem("sample:web:entry-layout");\n');
    write(root, `apps/${appId}/src/shared/ui/styles/globals.css`, ":root { color-scheme: light; }\n");
  }
  for (const [id, packageName] of [["library-ui", "@sample/library-ui"], ["app-shell", "@sample/app-shell"]]) {
    write(root, `packages/${id}/package.json`, JSON.stringify({ name: packageName, version: "0.1.0", private: true, type: "module",
      exports: id === "library-ui" ? { "./button": "./src/features/components/ui/button.tsx" } : { "./theme.css": "./src/theme.css" },
      ...(id === "library-ui" ? { peerDependencies: { react: "^19.0.0" } } : {}) }));
    write(root, `packages/${id}/tsconfig.json`, JSON.stringify({ compilerOptions: {
      module: "ESNext", moduleResolution: "bundler", target: "ESNext", jsx: "preserve", noEmit: true,
      strict: true, skipLibCheck: true, types: [],
    }, include: ["src/**/*.ts", "src/**/*.tsx", "src/**/*.d.ts"] }));
  }
  const packageLinks = path.join(root, "node_modules/@sample");
  fs.mkdirSync(packageLinks, { recursive: true });
  for (const packageId of ["library-ui", "app-shell"]) {
    const link = path.join(packageLinks, packageId);
    if (!fs.existsSync(link)) fs.symlinkSync(path.join(root, "packages", packageId), link, "junction");
  }
  const portable = createPortableArchitecture
    ? createPortableArchitecture({ ui: true, react: true })
    : {
        extensions: { "backend-integration": false, "client-state": false, "server-cache": false, "ui-state": false,
          "workflow-state": false, ui: true, react: true },
        decisions: { "ui-hooks": "directory", "ui-model": "colocated", "ui-model-mappers": "colocated",
          "ui-model-formatters": "colocated", "ui-local-state": "components" }, sourceRoots: [],
      };
  if (optIn) portable.decisions["ui-style-integrity"] = integrity;
  config.packages["library-ui"].policy.layout = "feature-layered";
  config.packages["library-ui"].policy.layers = Object.fromEntries(
    ["domain", "application", "infrastructure", "composition", "ui"].map((layer) => [layer, `src/features/{feature}/${layer}`]),
  );
  config.packages["library-ui"].policy.sourceEntrypoints = ["src/index.ts", "src/features/components/ui/button.tsx"];
  config.packages["library-ui"].policy.facade = { explicitExports: false, stableNames: false, directEntries: true };
  config.packages["library-ui"].policy.features = {
    components: { portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: [], portable },
  };
  config.packages["app-shell"].policy.sourceEntrypoints = ["src/index.ts", "src/theme.css"];
  config.packages["app-shell"].policy.facade = { explicitExports: false, stableNames: false, directEntries: true };
  const authored = authorRepositoryConfiguration ? authorRepositoryConfiguration(config) : config;
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(authored, null, 2));

  write(root, "packages/library-ui/src/features/components/ui/button.tsx", 'export function Button(): JSX.Element { return <button type="button">Action</button>; }\n');
  write(root, "packages/library-ui/src/index.ts", "export {};\n");
  write(root, "packages/app-shell/src/theme.css", ":root { --toolbar-token: #123; }\n");
  write(root, "packages/app-shell/src/index.ts", "export {};\n");
  write(root, "apps/web/src/app/use-presentation.ts", "export const presentationSignal = window.matchMedia(\"(max-width: 799px)\");\n");
  write(root, "apps/web/src/features/orders/ui/components/widget.module.css", [
    ".browser { padding-inline-start: 4px; }",
    ".behavior { display: block; }",
    ".unusedPrivate { color: red; }",
    ".readers { color: var(--missing-token); outline: var(--toolbar-token) solid; }",
    ".readers:has([data-toolbar-group]) { display: flex; }",
    "@container toolbar-shell (min-width: 4px) { .readers { display: block; } }",
    ".writer { --toolbar-token: #456; container-name: toolbar-shell; }",
  ].join("\n"));
  write(root, "apps/web/src/features/orders/ui/components/alternate.module.css", ".mobile { padding-inline-start: 12px; }\n");
  write(root, "apps/web/src/features/orders/ui/components/widget.tsx", [
    'import { Button } from "@sample/library-ui/button";',
    "",
    'import alternate from "@/features/orders/ui/components/alternate.module.css";',
    'import styles from "@/features/orders/ui/components/widget.module.css";',
    'export const badReads = [styles.mispelled, styles["notReal"]];',
    "const { alsoMissing: localMissing } = styles;",
    "export const missingRead = localMissing;",
    'export const selected = document.querySelector(`.${styles.behavior}`);',
    'export const signal = window.matchMedia("(max-width: 799px)");',
    'export const saved = localStorage.getItem("sample:web:entry-layout");',
    'type Layout = "grid" | "list";',
    'export function choose(layout: Layout): number { switch (layout) { case "grid": return 1; default: return 0; } }',
    'export const view = <section className={styles.browser} data-toolbar-group="primary" style={{ "--toolbar-token": "#789" }}><div className={`${styles.browser} ${alternate.mobile}`} /><div className={`${styles.readers} ${styles.writer}`} /><div className={styles.behavior} /><Button /></section>;',
  ].join("\n"));
  write(root, "apps/companion/src/features/orders/ui/index.tsx", 'export const companion = <main data-local-test="ok" />;\n');
  return { config: authored, integrity, dom, featureDecisions };
}
