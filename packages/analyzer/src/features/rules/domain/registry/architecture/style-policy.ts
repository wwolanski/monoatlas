import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { closedParametersSchema, decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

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
    certainty: "deterministic",
    tags: ["architecture", "styles", "css"],
    executors: [{ provider: "monoatlas", integration: "native", rule: "style-policy", file: "src/features/analysis/infrastructure/checks/styles.js" }],
  })];
})));
