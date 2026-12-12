import { getRoleGuide } from "@monoatlas/analyzer/architecture";
import { Lightbulb, ShieldAlert } from "lucide-react";

import styles from "@explorer/features/architecture-explorer/ui/components/inspector/beginner-overview.module.css";

import type { ReactElement } from "react";

interface BeginnerOverviewProps {
  role: string;
  kind: "directory" | "file";
  description?: string;
  example?: string;
  workspaceKind?: "react-client" | "node-server" | "package";
}

const workspaceGuides = {
  "react-client": {
    label: "Client application",
    purpose: "The part of the product that runs in a user’s browser. It presents information and turns user actions into requests or application behavior.",
    example: "A page, form, or reusable interface component that helps someone complete a task.",
    avoid: "Putting database access or server-only secrets in browser code.",
  },
  "node-server": {
    label: "Server application",
    purpose: "The part of the product that runs on a server. It handles requests, applies application rules, and connects to data stores or other services.",
    example: "A request handler that checks input, calls an application use case, and returns a response.",
    avoid: "Mixing request handling with business rules or exposing server credentials to the client.",
  },
  package: {
    label: "Shared package",
    purpose: "A reusable unit that applications can depend on through a clear public interface. Its contract describes what belongs here and how it can be used.",
    example: "A small library that exports shared domain types or a focused utility used by more than one workspace.",
    avoid: "Making unrelated applications depend on each other through private files or hidden implementation details.",
  },
} as const;

export function BeginnerOverview({ role, kind, description, example: choiceGuide, workspaceKind }: BeginnerOverviewProps): ReactElement {
  const guide = getRoleGuide(role);
  const workspaceGuide = workspaceKind ? workspaceGuides[workspaceKind] : undefined;
  const custom = guide.label === "Other" && !workspaceGuide;
  const purpose = custom ? description || (kind === "file" ? "This file belongs to the project’s own setup." : guide.purpose) : workspaceGuide?.purpose ?? guide.purpose;
  const example = choiceGuide ?? workspaceGuide?.example ?? guide.example;
  const avoid = workspaceGuide?.avoid ?? guide.avoid;
  return <section className={styles.overview} aria-label="Plain language guide">
    <h3 className={styles.heading}>What does this {kind === "directory" ? "folder" : "file"} do?</h3>
    <p>{purpose}</p>
    {(!custom || choiceGuide) && <div className={styles.note}><Lightbulb aria-hidden="true" /><p><strong>{choiceGuide ? "In practice" : "For example"}</strong>{example}</p></div>}
    {!custom && <div className={styles.avoid}><ShieldAlert aria-hidden="true" /><p><strong>Avoid</strong> {avoid.charAt(0).toLowerCase() + avoid.slice(1)}</p></div>}
  </section>;
}
