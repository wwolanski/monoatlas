const text = { type: "string", minLength: 1 };
const array = (items: object, minItems = 0) => ({ type: "array", uniqueItems: true, minItems, items });
const object = (properties: Record<string, object>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const paths = array({ type: "string", pattern: "^(?:\\.|[a-zA-Z0-9_-]+(?:/(?!\\.{1,2}(?:/|$))[a-zA-Z0-9_.-]+)*)$" }, 1);
const scope = object({ owner: { type: "string", pattern: "^(application|package|business-unit):[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$" }, paths });
const scopes = array(scope);
const kind = { enum: ["attribute", "custom-property", "container"] };
const shared = { kind, name: text, affects: scopes, consumers: scopes, writers: scopes, values: array(text) };
const source = { anyOf: [object({ kind: { const: "global" }, name: text }), object({ kind: { const: "import" }, module: text, export: text })] };
const sink = { anyOf: [
  object({ source: object({ kind: { const: "web-storage" }, method: { enum: ["getItem", "setItem", "removeItem"] } }), argument: { type: "integer", minimum: 0 }, propertyPath: array(text) }),
  object({ source: object({ kind: { const: "import" }, module: text, export: text }), argument: { type: "integer", minimum: 0 }, propertyPath: array(text) }),
  object({ source: object({ kind: { const: "jsx-prop" }, module: text, export: text }), prop: text, propertyPath: array(text) }),
] };
export const uiPresentationDecisionSchemas = {
  "ui-style-integrity": nullable(object({
    moduleExports: nullable(object({ semantics: { const: "css-modules" }, exportConvention: { enum: ["as-is", "camel-case", "camel-case-only", "dashes", "dashes-only"] }, importBindings: { const: "default" } })),
    customProperties: nullable(object({ styleSources: scopes, externalSupplies: array(object({ provider: text, names: array({ type: "string", pattern: "^--.+" }, 1) })) })),
    behavioralSelectors: { type: "boolean" }, unusedPrivateExports: { type: "boolean" }, cascadeConflicts: { type: "boolean" }, inventoryAudit: { type: "boolean" },
  })),
  "ui-dom-contracts": nullable(object({
    enforce: object(Object.fromEntries(["readAttributes", "readCustomProperties", "readContainers", "writeAttributes", "writeCustomProperties", "writeContainers"].map((id) => [id, { type: "boolean" }]))),
    definitions: array(object({ ...shared, paths, visibility: { enum: ["private", "public"] } })),
    external: array(object({ ...shared, provider: text })),
  })),
  "ui-presentation-policy": nullable(object({ affects: array(scope, 1), signals: array(object({ source, operation: { enum: ["call", "read", "subscribe"] }, firstArgument: nullable(array(text, 1)), allowed: scopes }), 1) })),
  "ui-host-preferences": nullable(object({ affects: array(scope, 1), keys: array(object({ match: object({ kind: { enum: ["exact", "prefix"] }, value: text }), allowed: scopes }), 1), sinks: array(sink, 1) })),
  "typed-switch-exhaustiveness": { enum: [true, null] },
} as const;

/** Semantic checks independent of repository owner resolution. */
export function uiPresentationDecisionIssue(id: string, value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const decision = value as Record<string, unknown>;
  if (id === "ui-style-integrity" && !decision.moduleExports && (decision.unusedPrivateExports || decision.cascadeConflicts)) {
    return "unusedPrivateExports and cascadeConflicts require moduleExports.";
  }
  if (id === "ui-presentation-policy") {
    for (const signal of decision.signals as readonly Record<string, unknown>[]) {
      if (signal.operation === "subscribe" && signal.firstArgument === null) return "Subscriptions require explicit event names in firstArgument.";
    }
  }
  if (id === "ui-dom-contracts") {
    const definitions = [...(decision.definitions as readonly Record<string, unknown>[]), ...(decision.external as readonly Record<string, unknown>[])];
    const seen = new Set<string>();
    for (const definition of definitions) {
      const name = String(definition.name);
      if (definition.kind === "attribute" && !/^data-[a-z][a-z0-9_.:-]*$/.test(name)) return "Attribute contract names must be exact data-* names.";
      if (definition.kind === "custom-property" && !/^--[^\s]+$/.test(name)) return "Custom property contract names must start with --.";
      if (definition.kind === "container" && (!/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(name) ||
        ["none", "normal", "initial", "inherit", "unset", "revert", "revert-layer", "default", "and", "or", "not"].includes(name.toLowerCase()))) {
        return "Container contract names must be static non-keyword identifiers.";
      }
      const identity = `${String(definition.kind)}:${name}:${String(JSON.stringify(definition.paths ?? definition.affects))}`;
      if (seen.has(identity)) return `Duplicate contract identity ${String(definition.kind)}:${name}.`;
      seen.add(identity);
    }
  }
  return null;
}

/** A complete example is a deliberate opt-in; examples are never persisted automatically. */
const uiPresentationDecisionOptions = [
  { id: "ui-style-integrity", label: "Style integrity", description: "Choose CSS Modules, custom-property and optional style checks for this UI owner.",
    schema: uiPresentationDecisionSchemas["ui-style-integrity"], example: {
      moduleExports: { semantics: "css-modules", exportConvention: "as-is", importBindings: "default" },
      customProperties: { styleSources: [], externalSupplies: [] }, behavioralSelectors: true,
      unusedPrivateExports: false, cascadeConflicts: false, inventoryAudit: false,
    } },
  { id: "ui-dom-contracts", label: "DOM and style contracts", description: "Declare ownership and independently select read and write checks for DOM and CSS contracts.",
    schema: uiPresentationDecisionSchemas["ui-dom-contracts"], example: {
      enforce: { readAttributes: true, readCustomProperties: true, readContainers: true,
        writeAttributes: true, writeCustomProperties: true, writeContainers: true }, definitions: [], external: [],
    } },
  { id: "ui-presentation-policy", label: "Presentation signals", description: "Assign raw presentation signals to explicit allowed locations within selected owners.",
    schema: uiPresentationDecisionSchemas["ui-presentation-policy"], example: {
      affects: [{ owner: "application:web", paths: ["src"] }], signals: [{ source: { kind: "global", name: "matchMedia" },
        operation: "call", firstArgument: null, allowed: [{ owner: "application:web", paths: ["src/app/presentation.ts"] }] }],
    } },
  { id: "ui-host-preferences", label: "Host preference keys", description: "Assign reserved preference keys and their recognized sinks to allowed locations.",
    schema: uiPresentationDecisionSchemas["ui-host-preferences"], example: {
      affects: [{ owner: "application:web", paths: ["src"] }], keys: [{ match: { kind: "exact", value: "example:web:layout" },
        allowed: [{ owner: "application:web", paths: ["src/app/composition"] }] }], sinks: [{ source: { kind: "web-storage", method: "getItem" }, argument: 0, propertyPath: [] }],
    } },
  { id: "typed-switch-exhaustiveness", label: "Typed switch exhaustiveness", description: "Require exhaustive finite union switches in a supported typed project for a client, package or server source owner.",
    schema: uiPresentationDecisionSchemas["typed-switch-exhaustiveness"], example: true },
] as const;

/** Discover opt-in shapes and examples; scope identifiers in examples must match the consumer repository. */
export function getUiPresentationDecisionOptions(): typeof uiPresentationDecisionOptions { return structuredClone(uiPresentationDecisionOptions); }
