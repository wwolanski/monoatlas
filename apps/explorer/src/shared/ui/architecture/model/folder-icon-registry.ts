import type { FolderIconKind, FolderIconName } from "@explorer/shared/ui/architecture/model/structure-icons.types.js";
import type { WorkspaceOwner } from "@explorer/shared/ui/architecture/model/workspace-owner.types.js";
import type { RepositoryModelReference } from "@monoatlas/analyzer/architecture";

const defaults = {
  default: "folder",
  ".monoatlas": "config",
  actions: "script",
  adapters: "plugin",
  api: "api",
  app: "app",
  application: "services",
  "application-state": "model",
  apps: "app",
  assembly: "module",
  assets: "asset",
  bootstrap: "app",
  cache: "db",
  changes: "flow",
  components: "component",
  composition: "module",
  config: "config",
  contracts: "interfaces",
  docs: "docs",
  domain: "blueprint",
  dto: "interfaces",
  e2e: "e2e",
  events: "flow",
  examples: "template",
  feature: "module",
  features: "common",
  fixtures: "mock",
  formatters: "helper",
  "global-state": "model",
  hooks: "hook",
  http: "api",
  infrastructure: "tools",
  integration: "test",
  invalidation: "flow",
  layout: "view",
  lib: "library",
  mappers: "helper",
  mocks: "mock",
  model: "model",
  modules: "common",
  "node-server": "server",
  package: "package",
  packages: "package",
  plugins: "plugin",
  ports: "interfaces",
  presentation: "controller",
  providers: "plugin",
  public: "public",
  read: "services",
  "react-client": "client",
  reports: "log",
  routes: "route",
  rules: "config",
  scripts: "script",
  selectors: "model",
  shared: "shared",
  src: "src",
  state: "model",
  storage: "db",
  store: "db",
  styles: "style",
  technical: "tools",
  tests: "test",
  tooling: "tools",
  types: "typings",
  ui: "view",
  "ui-state": "model",
  unmanaged: "folder",
  "use-cases": "services",
  "workflow-effects": "flow",
  "workflow-state": "model",
  workflows: "flow",
  write: "script",
} as const satisfies Record<string, FolderIconName>;

const kindLabels: Partial<Record<keyof typeof defaults, string>> = {
  default: "Other folders",
  feature: "Feature or server module",
  package: "Package workspace",
  "react-client": "React workspace",
  "node-server": "Node workspace",
  technical: "Technical workspace",
  unmanaged: "Unmanaged workspace",
};

export const folderIconKinds = (Object.keys(defaults) as Array<keyof typeof defaults>).map((value) => ({
  value,
  label: kindLabels[value] ?? `${value}/`,
}));

export function isFolderIconKind(value: string): value is FolderIconKind {
  return Object.hasOwn(defaults, value);
}

const roleKinds: ReadonlyMap<string, FolderIconKind> = new Map([
  ["source", "src"],
  ["public-api", "public"],
  ["units", "modules"],
  ["app-bootstrap", "bootstrap"],
  ["app-assembly", "assembly"],
  ["app-plugins", "plugins"],
]);

export function declaredFolderIconKinds(reference?: RepositoryModelReference): ReadonlyMap<string, FolderIconKind> {
  const kinds = new Map<string, FolderIconKind>();
  for (const app of reference?.applications ?? []) {
    for (const [role, path] of Object.entries(app.paths)) {
      if (!path) continue;
      const kind = role === "units" && app.unitKind === "feature" ? "features"
        : isFolderIconKind(role) ? role : roleKinds.get(role);
      if (kind) kinds.set(path, kind);
    }
    for (const unit of app.units) {
      kinds.set(unit.path, "feature");
      for (const [role, directory] of Object.entries(app.roles)) {
        if (isFolderIconKind(role)) kinds.set(`${unit.path}/${directory}`, role);
      }
    }
  }
  for (const pkg of reference?.packages ?? []) {
    if (pkg.policy.layout !== "layered") continue;
    for (const [role, directory] of Object.entries(pkg.policy.layers)) {
      if (isFolderIconKind(role)) kinds.set(pkg.root === "." ? directory : `${pkg.root}/${directory}`, role);
    }
  }
  return kinds;
}

export function folderIconKind(
  node: { path: string; role: string },
  workspaceKind?: WorkspaceOwner["kind"],
  declaredKind?: FolderIconKind,
): FolderIconKind {
  if (workspaceKind) return workspaceKind;
  if (declaredKind) return declaredKind;
  if (node.role === "feature" || node.role === "module") return "feature";
  const name = node.path.split("/").at(-1) ?? "";
  if (isFolderIconKind(name)) return name;
  if (isFolderIconKind(node.role)) return node.role;
  return roleKinds.get(node.role) ?? "default";
}

export function defaultFolderIcon(kind: FolderIconKind): FolderIconName {
  return defaults[kind];
}
