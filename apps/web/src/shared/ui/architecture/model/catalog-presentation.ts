import { architectureDecisionCatalog, type ArchitectureDecisionCatalog } from "@monoatlas/analyzer/architecture";
import { ArrowRightLeft, Braces, CalendarClock, CircleCheck, Database, FileCode2, FilePenLine, Filter, FolderTree, GitBranch, Globe, Group, Layers3, Link2, ListFilter, ListTodo, Network, PackageCheck, PanelsTopLeft, Plug, PlugZap, Radio, RefreshCw, Router, Scale, ShoppingCart, Warehouse, Workflow, type LucideIcon } from "lucide-react";

import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";

interface StructureRoleInfo { label: string; color: string; }
interface StateGuideEntry { name: string; location: string; layer: "ui" | "application" | "composition" | "infrastructure"; }

export const catalog: ArchitectureDecisionCatalog = architectureDecisionCatalog;
const blueprint = "feature-layered";
export const baseline = catalog.blueprints[blueprint];
export const extensions = Object.entries(catalog.extensions);
export const decisions = Object.entries(catalog.decisions);
export const semanticIcons: Record<string, LucideIcon> = {
  workflow: Workflow,
  router: Router,
  warehouse: Warehouse,
  filter: Filter,
  "shopping-cart": ShoppingCart,
  "file-pen-line": FilePenLine,
  "package-check": PackageCheck,
  "check-circle": CircleCheck,
  network: Network,
  database: Database,
  panels: PanelsTopLeft,
  layers: Layers3,
  plug: Plug,
  "arrow-right-left": ArrowRightLeft,
  braces: Braces,
  "list-filter": ListFilter,
  "refresh-cw": RefreshCw,
  group: Group,
  split: GitBranch,
  "file-code": FileCode2,
  "folder-tree": FolderTree,
  "git-branch": GitBranch,
  radio: Radio,
  link: Link2,
  package: workspacePresentation.package.icon,
  globe: Globe,
  "calendar-clock": CalendarClock,
  "list-todo": ListTodo,
  scale: Scale,
  "plug-zap": PlugZap,
};
export const ROLES: Record<string, StructureRoleInfo> = {
  domain: { label: "Domain", color: "amber" }, application: { label: "Application", color: "blue" },
  infrastructure: { label: "Infrastructure", color: "violet" }, ui: { label: "UI", color: "green" },
  composition: { label: "Composition", color: "pink" }, state: { label: "State", color: "blue" },
  feature: { label: "Feature", color: "violet" }, features: { label: "Features", color: "violet" },
  shared: { label: "Shared", color: "gray" }, "public-api": { label: "Public API", color: "blue" },
  package: { label: "Package", color: workspacePresentation.package.tone }, packages: { label: "Packages", color: workspacePresentation.package.tone },
  tests: { label: "Tests", color: "green" }, entrypoint: { label: "Entrypoint", color: "blue" },
};
export const STATE_GUIDE: readonly StateGuideEntry[] = [
  { name: "Local component state", location: "React component (always available)", layer: "ui" },
  { name: "Generic UI hooks", location: "ui/hooks (optional when unused)", layer: "ui" },
  { name: "Presentation helpers", location: "Beside components or ui/model", layer: "ui" },
  { name: "Presentation mappers", location: "Beside models or ui/model/mappers", layer: "ui" },
  { name: "Presentation formatters", location: "Beside models or ui/model/formatters", layer: "ui" },
  { name: "Feature UI state", location: "ui/state/store", layer: "ui" },
  { name: "UI selectors", location: "Beside state or ui/state/selectors", layer: "ui" },
  { name: "UI state binding", location: "ui/hooks/ui-state", layer: "ui" },
  { name: "State providers", location: "ui/providers/<state-owner> (when used)", layer: "ui" },
  { name: "Application state binding", location: "ui/hooks/application-state", layer: "ui" },
  { name: "Feature application state", location: "application/state/store", layer: "application" },
  { name: "Workflow state", location: "application/state/workflows", layer: "application" },
  { name: "Global state", location: "app/state/store", layer: "composition" },
  { name: "Server cache", location: "infrastructure/api", layer: "infrastructure" },
];
