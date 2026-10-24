import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const profileDependency = defineMessage({
  code: "ARCH-026",
  summary: "Feature-layered dependencies must respect app, shared UI and transport ownership.",
  reason: "Application wiring belongs to app. Shared transport is still infrastructure, even when its implementation is reusable.",
  fix: "Move application wiring into app or feature composition. Make application/domain depend on a pure contract and inject the transport implementation through composition; UI calls application behavior.",
  details: ["Active only with architecture.profile: feature-layered. Features cannot import app; domain/application and shared pure code cannot import shared UI or HTTP; UI cannot import shared HTTP. ARCH-024 and ARCH-025 independently protect shared roles from dependencies on features and app."],
  configuration: { inputs: [{ path: "architecture", role: "architecture-profile", description: "Versioned feature-layered profile and role-to-directory mappings." }] },
  executors: [{ provider: "eslint-plugin-boundaries", integration: "eslint-plugin", rule: "boundaries/dependencies", file: "src/infrastructure/eslint/create-config.js" }],
});
