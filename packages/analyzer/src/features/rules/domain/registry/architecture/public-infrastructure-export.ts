import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const publicInfrastructureExport = defineMessage({
  code: "API-001",
  subject: "export-declaration",
  summary: "Module public API must not expose private infrastructure implementations.",
  reason: "Infrastructure is a private implementation detail of its owner. Aliases, transparent wrappers, returned objects, and factory results still expose the implementation when their value or public type comes from infrastructure.",
  details: [
    "Checks package entry files themselves as well as export chains. A manifest subpath directed at a private infrastructure file exposes it even when the file has no imports.",
    "Recognizes resolved public export origins, including identity-preserving aliases, transparent delegation, and statically exposed object members when their implementation is in a declared infrastructure layer.",
    "Cycles, ambiguous origins, and computed or dynamic construction cannot establish that an export is private or safe. Review unknown coverage separately from findings.",
  ],
  fix: "Identify what callers need and remove unused exports. Keep pure calculations in their owning model and rendering in the UI when the profile supports it. Declare public types independently of private adapters, including types selected with typeof or ReturnType. When the owner requires an application operation, implement it in Application and wire its dependencies in Composition. Do not forward the adapter through a new name, wrapper, object, or factory. Pure domain functions and configured application operations may remain public when the owner's policy allows them.",
  configuration: { architecture: {
    status: "declared", effects: ["backend-public-api-privacy", "remote-cache-public-api-privacy"],
    reason: "Feature backend and remote-cache policies keep infrastructure implementations private from the module public API.",
  } },
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/eslint/create-config.js",
    },
  ],
});
