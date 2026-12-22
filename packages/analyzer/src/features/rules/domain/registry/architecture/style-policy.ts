import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { closedParametersSchema, decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

const ownerScopeSchema = {
  type: "object",
  required: ["owner", "paths"],
  properties: {
    owner: { type: "string", minLength: 1 },
    paths: { type: "array", items: { type: "string", minLength: 1 } },
      excludedPaths: { type: "array", items: { type: "string", minLength: 1 } },
  },
  additionalProperties: false,
} as const;
const decisionScopeParameters = closedParametersSchema({
  decision: { type: "object" },
  scope: { type: "array", items: ownerScopeSchema },
});

const sharedInputs = [
  { path: "architecture", role: "architecture-profile", description: "Declares the repository styling contract and its resolved roles." },
  { path: "paths.source", role: "source-root", description: "Locates the source tree whose styles are checked." },
  { path: "resolved style ownership and CSS imports", role: "checker-facts", description: "The checker resolves stylesheet ownership and recognized import edges before evaluating each fixed requirement." },
];
const globalInputs = [
  ...sharedInputs,
  { path: "architecture.decisions.global-style-organization", role: "style-organization", description: "Selects whether the global style entry is one file or may import split global styles." },
  { path: "resolved application bootstrap", role: "entrypoint", description: "Identifies the configured application bootstrap that loads repository-global styles." },
];
const organizationInputs = [
  ...sharedInputs,
  { path: "architecture.decisions.global-style-organization", role: "style-organization", description: "Selects whether the global style entry is one file or may import split global styles." },
];
const portableUiInputs = [
  { path: "packagePolicy.packages.<package>.portable.extensions.ui", role: "portable-ui-activation", description: "Enables component style analysis only for a package that explicitly declares a UI role." },
  { path: "packagePolicy.packages.<package>.features.<feature>.portable.extensions.ui", role: "portable-feature-ui-activation", description: "Enables component style analysis for this package feature's own UI scope." },
  { path: "resolved portable UI root and component owner", role: "checker-facts", description: "Restricts portable stylesheet checks to the owning UI scope and its resolved component directories." },
];

const definitions = [
  {
    code: "STYLE-001",
    subject: "source-code",
    summary: "Stylesheets must be placed in an area that owns their responsibility.",
    reason: "A predictable style location keeps global, shared, feature and application-shell styles within the architecture area that owns them.",
    fix: "Move the stylesheet into the global-style, shared-component, feature-component, or app-layout location that owns its responsibility.",
    effect: "style-placement",
    parametersSchema: closedParametersSchema({
      activation: { type: "string", minLength: 1 },
      organization: { anyOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
    }),
    inputs: [...organizationInputs, ...portableUiInputs],
  },
  {
    code: "STYLE-002",
    subject: "source-code",
    summary: "Styles for local components must use CSS Modules.",
    reason: "Local component styles need selector scoping so they do not unintentionally affect unrelated UI.",
    fix: "Rename the local stylesheet to the `.module.css` convention and import its module from the owning component area.",
    effect: "style-local-module",
    parametersSchema: decisionParameters("activation"),
    inputs: [...sharedInputs, ...portableUiInputs],
  },
  {
    code: "STYLE-003",
    subject: "source-code",
    summary: "Local component styles must not declare globally scoped CSS effects.",
    reason: "Unscoped selectors and document-wide CSS definitions can affect elements outside the component that owns a local stylesheet.",
    fix: "Anchor selectors to a local component class or ID and keep global selectors, font faces and other document-wide definitions in the global style entry.",
    effect: "style-local-scope",
    parametersSchema: decisionParameters("activation"),
    inputs: [...sharedInputs, ...portableUiInputs],
  },
  {
    code: "STYLE-004",
    subject: "dependency-edge",
    summary: "Local stylesheets may be imported only within their owning UI area.",
    reason: "A feature, shared UI area, or application layout owns its local stylesheet and other areas should depend on its public component contract instead.",
    fix: "Import the owning component through its public API and keep the stylesheet import inside its owning feature, shared UI, or app layout.",
    effect: "style-owner-import",
    parametersSchema: decisionParameters("activation"),
    inputs: [...sharedInputs, ...portableUiInputs],
  },
  {
    code: "STYLE-005",
    subject: "dependency-edge",
    summary: "The application bootstrap must load the declared global style entry.",
    reason: "Global document styles and theme setup take effect only when the application entry imports them.",
    fix: "Import `shared/ui/styles/globals.css` from the configured application bootstrap.",
    effect: "style-bootstrap-global",
    parametersSchema: decisionParameters("activation"),
    inputs: globalInputs,
  },
  {
    code: "STYLE-006",
    subject: "dependency-edge",
    summary: "Global stylesheets must be loaded only through the declared global style entry.",
    reason: "One declared entry keeps global CSS loading predictable and prevents unrelated modules from injecting document-wide styles.",
    fix: "Load global stylesheet files through `shared/ui/styles/globals.css` and keep local stylesheet imports within their owning UI area.",
    effect: "style-global-import",
    parametersSchema: decisionParameters("activation"),
    inputs: globalInputs,
  },
  {
    code: "STYLE-007",
    subject: "source-code",
    summary: "Static CSS Module reads must name an export from the resolved stylesheet.",
    reason: "A stylesheet import is a contract whose exported keys must exist for every statically recognized property read.",
    fix: "Correct the key or add the intended local class to the resolved CSS Module using the configured export convention.",
    effect: "style-module-exports",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-style-integrity.moduleExports", role: "css-module-contract", description: "Selects the supported CSS Modules semantics, export convention, and import binding forms used to resolve exported keys." }],
  },
  {
    code: "STYLE-008",
    subject: "source-code",
    summary: "Every recognized CSS custom property reference must have a known supply or fallback.",
    reason: "A resolved token supply or complete fallback is required for a statically recognized custom property reference.",
    fix: "Define the custom property in an applicable stylesheet, declare its external provider, or add a fallback that is itself supplied.",
    effect: "style-custom-properties",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-style-integrity.customProperties", role: "custom-property-supplies", description: "Declares additional owner-scoped stylesheet sources and named external providers for custom properties." }],
  },
  {
    code: "STYLE-010",
    subject: "dependency-edge",
    summary: "Reads of declared DOM attributes must be allowed by the contract owner.",
    reason: "A declared data attribute is a cross-owner contract, and only its owner or an authorized consumer may read it.",
    fix: "Remove the cross-owner selector or read, or grant the reading owner an explicit consumer scope in the contract.",
    effect: "style-contract-read-attributes",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-dom-contracts.definitions[]", role: "dom-contract", description: "Declares exact data-attribute identities, owner paths, affected paths, and authorized consumers." }],
  },
  {
    code: "STYLE-011",
    subject: "dependency-edge",
    summary: "Reads of declared CSS custom properties must be allowed by the contract owner.",
    reason: "A declared custom property is a cross-owner contract, and only its owner or an authorized consumer may read it.",
    fix: "Use an owned token or grant the reading owner an explicit consumer scope in the custom-property contract.",
    effect: "style-contract-read-custom-properties",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-dom-contracts.definitions[]", role: "dom-contract", description: "Declares exact custom-property identities, owner paths, affected paths, and authorized consumers." }],
  },
  {
    code: "STYLE-012",
    subject: "dependency-edge",
    summary: "Reads of declared named containers must be allowed by the contract owner.",
    reason: "A named CSS container is a cross-owner contract, and only its owner or an authorized consumer may query it.",
    fix: "Keep the query in the owning scope or grant the reading owner an explicit consumer scope in the container contract.",
    effect: "style-contract-read-containers",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-dom-contracts.definitions[]", role: "dom-contract", description: "Declares exact named-container identities, owner paths, affected paths, and authorized consumers." }],
  },
  {
    code: "STYLE-013",
    subject: "dependency-edge",
    summary: "Writes to declared DOM attributes must be allowed by the contract owner.",
    reason: "A declared data attribute is a cross-owner contract, and only its owner or an authorized writer may change it.",
    fix: "Move the write to the owner or grant the writing owner an explicit writer scope in the contract.",
    effect: "style-contract-write-attributes",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-dom-contracts.definitions[]", role: "dom-contract", description: "Declares exact data-attribute identities, owner paths, affected paths, and authorized writers." }],
  },
  {
    code: "STYLE-014",
    subject: "dependency-edge",
    summary: "Writes to declared CSS custom properties must be allowed by the contract owner.",
    reason: "A declared custom property is a cross-owner contract, and only its owner or an authorized writer may set it.",
    fix: "Move the declaration or mutation to the owner, or grant the writing owner an explicit writer scope in the contract.",
    effect: "style-contract-write-custom-properties",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-dom-contracts.definitions[]", role: "dom-contract", description: "Declares exact custom-property identities, owner paths, affected paths, and authorized writers." }],
  },
  {
    code: "STYLE-015",
    subject: "dependency-edge",
    summary: "Declarations of named containers must be allowed by the contract owner.",
    reason: "A named CSS container is a cross-owner contract, and only its owner or an authorized writer may declare it.",
    fix: "Declare the named container in its owning scope or grant the declaring owner an explicit writer scope in the contract.",
    effect: "style-contract-write-containers",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-dom-contracts.definitions[]", role: "dom-contract", description: "Declares exact named-container identities, owner paths, affected paths, and authorized writers." }],
  },
  {
    code: "STYLE-016",
    subject: "source-code",
    summary: "Private CSS Module exports should have a statically observed consumer.",
    reason: "Unused private exports can leave dead local style contracts, but the analyzer must have a complete recognized importer graph before warning.",
    fix: "Remove the unused private export after reviewing its complete importer scope, or add a recognized consumer if it is required.",
    effect: "style-unused-private-exports",
    certainty: "static-approximation",
    defaultSeverity: "warning",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-style-integrity.unusedPrivateExports", role: "optional-style-analysis", description: "Selects the warning check for unused private CSS Module exports when module export configuration and importer coverage are complete." }],
  },
  {
    code: "STYLE-017",
    subject: "source-code",
    summary: "Recognized classes on the same element should not compete in the supported CSS cascade subset.",
    reason: "Conflicting declarations from different modules can make layout depend on stylesheet order when the analyzer proves identical layer and conditions.",
    fix: "Remove the competing declaration or make its layer, condition, property, or value unambiguous for the intended element.",
    effect: "style-cascade-conflicts",
    certainty: "static-approximation",
    defaultSeverity: "warning",
    parametersSchema: decisionScopeParameters,
    inputs: [...sharedInputs, { path: "ui-style-integrity.cascadeConflicts", role: "optional-style-analysis", description: "Selects warnings for proven conflicts within the supported CSS cascade subset; unsupported selectors and conditions remain outside proof." }],
  },
];

export const stylePolicyMessages = Object.freeze(Object.fromEntries<RuleDefinition>(definitions.map((definition) => {
  const { effect, inputs, ...rule } = definition;
  return [rule.code, defineMessage({
    ...rule,
    configuration: {
      architecture: { status: "declared", effects: [effect], reason: `This requirement is established by the repository styling contract (${effect}).` },
      inputs,
    },
    capability: "repository.styles.architecture",
    certainty: rule.certainty ?? "deterministic",
    tags: ["architecture", "styles", "css"],
    executors: [{ provider: "monoatlas", integration: "native", rule: "style-policy", file: "src/features/analysis/infrastructure/checks/styles.js" }],
  })];
})));
