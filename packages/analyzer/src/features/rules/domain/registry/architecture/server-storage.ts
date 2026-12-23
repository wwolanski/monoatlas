import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const serverStorageMessages = {
  serverStorageSelection: defineMessage({
    code: "SERVER-003",
    summary: "Declared module storage must match its recognized generated adapter selection.",
    reason: "The owning module's storage declaration needs to agree with the concrete adapter selected by its generated composition.",
    fix: "Select the declared memory or PostgreSQL adapter in the module composition, or update the module's storage declaration.",
    subject: "api-call",
    capability: "architecture.server.server-003",
    certainty: "static-approximation",
    parametersSchema: {
      type: "object",
      properties: { storage: { enum: ["memory", "postgres"] } },
      required: ["storage"],
      additionalProperties: false,
    },
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "Module storage belongs to the server ownership catalog and is evaluated from its business-unit composition." },
      inputs: [
        { path: "applications.<id>.architecture.modules.<module>.decisions.storage", role: "requirement-activation", description: "Declares the selected in-memory or PostgreSQL storage for a business module." },
        { path: "serverStorage.composition", role: "checker-facts", description: "Recognized direct Notes repository and Inventory adapter bindings; custom, unresolved and injected wiring remains unknown." },
      ],
    },
    details: [
      "Only the generated Notes module registration, legacy Notes repository wrapper and Inventory composition forms are recognized. Recognition follows imported adapter bindings and direct factory calls, not file names alone.",
      "The recognized default fallback establishes the storage selection. Custom or unresolved composition, and externally supplied storage without a recognized fallback binding, remain unknown.",
    ],
    executors: [{ provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" }],
  }),
};
