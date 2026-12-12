import { AppWindow, Boxes, CalendarClock, ListTodo, ScrollText, Braces, Component, Database, FlaskConical, FolderCog, FolderTree, Globe, Layers3, LayoutPanelLeft, Network, Package, Plug, Puzzle, Route, Server, ShieldCheck, Signpost, Target, Warehouse, Workflow, type LucideIcon } from "lucide-react";

import { catalog, semanticIcons } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import styles from "@explorer/shared/ui/components/entity.module.css";

import type { ReactElement } from "react";

const entities = {
  fastify: [Globe, "blue"], schedule: [CalendarClock, "amber"], workers: [ListTodo, "violet"], logging: [ScrollText, "teal"],
  extension: [Puzzle, "teal"], decision: [Signpost, "violet"], rule: [ShieldCheck, "orange"], application: [AppWindow, "blue"],
  system: [Warehouse, "cyan"], project: [FolderCog, "indigo"], target: [Target, "pink"], feature: [Component, "indigo"], repository: [Boxes, "slate"], tests: [FlaskConical, "teal"],
  "react-client": [AppWindow, "blue"], "node-server": [Server, "teal"], package: [Package, "amber"],
  "backend-integration": [Network, "violet"], "client-state": [Database, "emerald"], "server-cache": [Layers3, "cyan"],
  "ui-state": [LayoutPanelLeft, "pink"], "workflow-state": [Workflow, "blue"], "global-state": [Globe, "teal"],
  "global-styles": [Braces, "amber"], "ports-and-adapters": [Plug, "indigo"], effect: [Route, "indigo"],
} as const;

export function Entity({ kind, size = 28 }: { kind: string; size?: number }): ReactElement {
  const identity = (catalog.decisions[kind] ?? catalog.modules[kind] ?? catalog.configurationCategories[kind])?.identity;
  const [Icon, tone]: readonly [LucideIcon, string] = Object.hasOwn(entities, kind) ? entities[kind as keyof typeof entities]
    : [semanticIcons[identity?.icon] ?? FolderTree, identity?.color ?? "slate"];
  return <span aria-hidden="true" className={styles.mark} data-tone={tone} style={{ width: size, height: size }}><Icon size={Math.round(size * .58)} /></span>;
}
