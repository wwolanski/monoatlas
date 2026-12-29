import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const serverStorageMessages = {
  serverStorageSelection: defineMessage({
    code: "SERVER-003",
    summary: "Declared module storage must match its recognized adapter selection.",
    reason: "The owning module's storage declaration needs to agree with the concrete adapter selected by its composition.",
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
        { path: "applications.<id>.architecture.modules.<module>.decisions.storage-binding", role: "checker-facts", description: "Optional custom composition entry and engine-to-adapter identities; the checker must still observe direct returned wiring." },
        { path: "serverStorage.composition", role: "checker-facts", description: "Recognized generated bindings and explicitly declared custom factories directly returning an imported declared adapter; unresolved and injected wiring remains unknown." },
      ],
    },
    details: [
      "Generated Notes and Inventory forms are recognized. An explicitly declared custom composition factory is recognized when its sole statement returns a direct call to a declared imported adapter factory. Adapter engine identity is declared, and invocation is observed.",
      "The recognized default fallback establishes the storage selection. Other custom or unresolved composition, and externally supplied storage without a recognized fallback binding, remain unknown. A planned-storage decision does not activate this requirement.",
    ],
    executors: [{ provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" }],
  }),
};
