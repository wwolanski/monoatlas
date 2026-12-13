import { AppWindow, ArrowRightLeft, BellRing, Boxes, Braces, CalendarClock, Component, Database, FileCode2, FileSignature, FlaskConical, FolderCog, FolderTree, GitBranch, Globe, Layers3, LayoutPanelLeft, ListFilter, ListTodo, Network, Package, PenLine, Plug, PlugZap, Puzzle, Radio, Route, Router, ScrollText, ShieldCheck, Signpost, SlidersHorizontal, Target, Warehouse, Workflow, type LucideIcon } from "lucide-react";

import { catalog, semanticIcons } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { workspaceStyle } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import styles from "@web/shared/ui/components/entity.module.css";

import type { ReactElement } from "react";

const entities = {
  "state-binding": [Radio, "cyan"], "state-subscriptions": [BellRing, "blue"], "state-access": [PenLine, "amber"],
  "state-selectors": [ListFilter, "indigo"], "state-actions": [ArrowRightLeft, "violet"],
  "ui-hooks": [Plug, "indigo"], "ui-model": [Boxes, "amber"], "ui-local-state": [Component, "pink"],
  profile: [SlidersHorizontal, "slate"], runtime: [PlugZap, "teal"], module: [Boxes, "indigo"], operations: [Router, "blue"], seed: [Package, "indigo"],
  contract: [FileSignature, "amber"], dependencies: [GitBranch, "violet"], "public-files": [FileCode2, "blue"],
  ports: [Plug, "indigo"], storage: [Database, "emerald"], routes: [Router, "blue"], http: [Globe, "blue"],
  redact: [ShieldCheck, "teal"], job: [CalendarClock, "amber"], queues: [ListTodo, "violet"], adapter: [Plug, "indigo"], consumer: [Radio, "violet"],
  fastify: [Globe, "blue"], schedule: [CalendarClock, "amber"], workers: [ListTodo, "violet"], logging: [ScrollText, "teal"],
  extension: [Puzzle, "teal"], decision: [Signpost, "violet"], rule: [ShieldCheck, "orange"], application: [AppWindow, "blue"],
  system: [Warehouse, "cyan"], project: [FolderCog, "indigo"], target: [Target, "pink"], feature: [Component, "indigo"], repository: [Boxes, "slate"], tests: [FlaskConical, "teal"],
  "backend-integration": [Network, "violet"], "client-state": [Database, "emerald"], "server-cache": [Layers3, "cyan"],
  "ui-state": [LayoutPanelLeft, "pink"], "workflow-state": [Workflow, "blue"], "global-state": [Globe, "teal"],
  "global-styles": [Braces, "amber"], "ports-and-adapters": [Plug, "indigo"], effect: [Route, "indigo"],
} as const;

export function Entity({ kind, size = 28 }: { kind: string; size?: number }): ReactElement {
  const workspace = workspaceStyle(kind);
  const identity = (catalog.decisions[kind] ?? catalog.modules[kind] ?? catalog.configurationCategories[kind])?.identity;
  const key = kind.replace(/^(ui|global)-(?=state-)/, "");
  const [Icon, tone]: readonly [LucideIcon, string] = workspace ? [workspace.icon, workspace.tone]
    : Object.hasOwn(entities, key) ? entities[key as keyof typeof entities]
    : [semanticIcons[identity?.icon] ?? FolderTree, identity?.color ?? "slate"];
  return <span aria-hidden="true" className={styles.mark} data-tone={tone} style={{ width: size, height: size }}><Icon size={Math.round(size * .58)} /></span>;
}
