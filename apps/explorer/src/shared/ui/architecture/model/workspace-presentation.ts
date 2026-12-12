import { AppWindow, Folder, Package, Server, Wrench } from "lucide-react";

import type { WorkspaceOwner } from "@explorer/shared/ui/architecture/model/workspace-owner.types.js";
import type { PackageCapability, PackageContract } from "@monoatlas/analyzer/architecture";


export const workspacePresentation = {
  "react-client": { icon: AppWindow, description: "A React application that runs in the browser, organized by feature." },
  "node-server": { icon: Server, description: "A Node.js application for APIs and background work, organized by module." },
  package: { icon: Package, description: "Code imported by other workspaces through a public package entry." },
  technical: { icon: Wrench, description: "An existing tool or service tracked by language and purpose." },
  unmanaged: { icon: Folder, description: "An existing directory excluded from managed architecture." },
} satisfies Record<WorkspaceOwner["kind"], { icon: typeof Folder; description: string }>;

export const packageEnvironments = { browser: "Browser", node: "Node.js", tooling: "Development tools" } satisfies Record<PackageCapability, string>;

export const packageResponsibilities = {
  contracts: { label: "API contracts", description: "Share request and response schemas between clients and servers." },
  pure: { label: "Shared logic", description: "Share calculations and domain logic across browser and Node.js." },
  browser: { label: "Browser library", description: "Share code that uses browser APIs, such as storage or the DOM." },
  node: { label: "Node.js library", description: "Share server-side code that uses Node.js APIs." },
  tooling: { label: "Development tools", description: "Share build scripts, generators or checks used during development." },
} satisfies Record<PackageContract["kind"], { label: string; description: string }>;

export const serverSettings = {
  fastify: "HTTP", schedule: "Schedule", workers: "Workers", operations: "API operations",
};
export const packageSettings = {
  contract: "Package contract", dependencies: "Runtimes and dependencies",
};
