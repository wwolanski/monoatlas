import { architectureDecisionCatalog } from "@repoatlas/analyzer/architecture";
import { ArrowRightLeft, Braces, Database, FileCode2, FolderTree, GitBranch, Group, Layers3, Link2, ListFilter, Network, Package, PanelsTopLeft, Plug, Radio, RefreshCw, Router, Scale, Workflow, type LucideIcon } from "lucide-react";

import type { DecisionOption, SemanticIdentity } from "@web/features/structure/domain/structure.types.js";

interface DecisionDefinition {
  label: string; description: string; scope: "repository" | "feature"; requires?: string; module: string; affects: string[]; identity: SemanticIdentity; default: string; options: Record<string, DecisionOption>;
}
interface ExtensionDefinition { label: string; description: string; default: boolean; module: string; requires?: string[]; }
interface ModuleDefinition { label: string; description: string; scope: "repository" | "feature"; extension?: string; identity: SemanticIdentity; }
interface BlueprintDefinition { decisions: Record<string, string>; extensions: Record<string, boolean>; policies: string[]; }
interface DecisionCatalog { version: number; blueprints: Record<string, BlueprintDefinition>; decisions: Record<string, DecisionDefinition>; extensions: Record<string, ExtensionDefinition>; modules: Record<string, ModuleDefinition>; }
interface StructureRoleInfo { label: string; color: string; }
interface StateGuideEntry { name: string; location: string; layer: "ui" | "application" | "composition" | "infrastructure"; }

export const catalog = architectureDecisionCatalog as DecisionCatalog;
const blueprint = "feature-layered";
export const baseline = catalog.blueprints[blueprint];
export const extensions = Object.entries(catalog.extensions);
export const decisions = Object.entries(catalog.decisions);
export const semanticIcons: Record<string, LucideIcon> = {
  workflow: Workflow,
  router: Router,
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
  package: Package,
  scale: Scale,
};
export const ROLES: Record<string, StructureRoleInfo> = {
  domain: { label: "Domain", color: "amber" }, application: { label: "Application", color: "blue" },
  infrastructure: { label: "Infrastructure", color: "violet" }, ui: { label: "UI", color: "green" },
  composition: { label: "Composition", color: "pink" }, state: { label: "State", color: "blue" },
  feature: { label: "Feature", color: "violet" }, features: { label: "Features", color: "violet" },
  shared: { label: "Shared", color: "gray" }, "public-api": { label: "Public API", color: "blue" },
  package: { label: "Package", color: "amber" }, packages: { label: "Packages", color: "amber" },
  tests: { label: "Tests", color: "green" }, entrypoint: { label: "Entrypoint", color: "blue" },
};
export const STATE_GUIDE: readonly StateGuideEntry[] = [
  { name: "Component", location: "Beside its component", layer: "ui" },
  { name: "Feature", location: "application/state", layer: "application" },
  { name: "Application", location: "app/state", layer: "composition" },
  { name: "Server cache", location: "infrastructure/api", layer: "infrastructure" },
];
