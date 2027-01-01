import { domainStateFramework, domainApplicationStore, featureAppComposition, pureCodeSharedUi, uiTransport, selectedIntegration, integrationRole, applicationPresentationBoundary, applicationTransportBoundary, coreDirectIo, applicationDirectIo } from "#src/features/rules/domain/registry/architecture/boundary-successors.js";
import { configured, configuredWithInputs } from "#src/features/rules/domain/registry/architecture/definition-inputs.js";
import { extensionRealizationMessages } from "#src/features/rules/domain/registry/architecture/extension-realization.js";
import { fastifyMessages } from "#src/features/rules/domain/registry/architecture/fastify.js";
import { innerLayerToComposition } from "#src/features/rules/domain/registry/architecture/inner-layer-to-composition.js";
import { selfPublicEntrypointImport } from "#src/features/rules/domain/registry/architecture/self-public-entrypoint-import.js";
import { serverRuntimeMessages } from "#src/features/rules/domain/registry/architecture/server-runtime.js";
import { serverStorageMessages } from "#src/features/rules/domain/registry/architecture/server-storage.js";
import { sharedToApp } from "#src/features/rules/domain/registry/architecture/shared-to-app.js";
import { sharedToFeature } from "#src/features/rules/domain/registry/architecture/shared-to-feature.js";
import { stateDuplicateRead } from "#src/features/rules/domain/registry/architecture/state-duplicate-read.js";
import { stateMirror } from "#src/features/rules/domain/registry/architecture/state-mirror.js";
import { stateRequirementMessages } from "#src/features/rules/domain/registry/architecture/state-requirements.js";
import { selectorRuntimeDependencies, selectorExternalEffects, selectorInputMutation } from "#src/features/rules/domain/registry/architecture/state-selectors.js";
import { stylePolicyMessages } from "#src/features/rules/domain/registry/architecture/style-policy.js";
import { uiHookPlacement } from "#src/features/rules/domain/registry/architecture/ui-hook-placement.js";
import { uiModelPlacement } from "#src/features/rules/domain/registry/architecture/ui-model-placement.js";
import { uiModelRuntimeBoundary, uiFormatterMapperBoundary } from "#src/features/rules/domain/registry/architecture/ui-model-purity.js";
import { uiViewFormatterResponsibility, uiViewMapperResponsibility } from "#src/features/rules/domain/registry/architecture/ui-transform-placement.js";

export const systemPolicyMessages = {
  domainStateFramework: configured(domainStateFramework),
  domainApplicationStore: configured(domainApplicationStore),
  featureAppComposition: configured(featureAppComposition),
  pureCodeSharedUi: configured(pureCodeSharedUi),
  uiTransport: configured(uiTransport),
  selectedIntegration: configured(selectedIntegration),
  integrationRole: configured(integrationRole),
  applicationPresentationBoundary: configured(applicationPresentationBoundary),
  applicationTransportBoundary: configured(applicationTransportBoundary),
  coreDirectIo: configured(coreDirectIo),
  applicationDirectIo: configured(applicationDirectIo),
  innerLayerToComposition: configured(innerLayerToComposition),
  selfPublicEntrypointImport: configured(selfPublicEntrypointImport),
  sharedToFeature: configured(sharedToFeature),
  sharedToApp: configured(sharedToApp),
  ...stateRequirementMessages,
  ...fastifyMessages,
  ...serverRuntimeMessages,
  ...serverStorageMessages,
  ...extensionRealizationMessages,
  stateMirror: configured(stateMirror),
  stateDuplicateRead: configured(stateDuplicateRead),
  uiViewMapperResponsibility: configured(uiViewMapperResponsibility),
  uiViewFormatterResponsibility: configured(uiViewFormatterResponsibility),
  selectorRuntimeDependencies: configured(selectorRuntimeDependencies),
  selectorExternalEffects: configured(selectorExternalEffects),
  selectorInputMutation: configured(selectorInputMutation),
  uiHookPlacement: configuredWithInputs(uiHookPlacement, [
    { path: "architecture.features.<feature>.decisions.ui-hooks", role: "hook-placement", description: "Declares the fixed feature ui/hooks boundary, independently of state binding choices." },
    { path: "resolved node.uiRole", role: "resolved-role", description: "The resolved UI role identifies component, hook, or model locations independently of folder spelling." },
  ]),
  uiModelPlacement: configured(uiModelPlacement),
  uiModelRuntimeBoundary: configured(uiModelRuntimeBoundary),
  uiFormatterMapperBoundary: configured(uiFormatterMapperBoundary),
  ...stylePolicyMessages,
};
