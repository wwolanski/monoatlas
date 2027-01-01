import { applicationToInfrastructure } from "#src/features/rules/domain/registry/architecture/application-to-infrastructure.js";
import { configured } from "#src/features/rules/domain/registry/architecture/definition-inputs.js";
import { domainToApplication } from "#src/features/rules/domain/registry/architecture/domain-to-application.js";
import { domainToInfrastructure } from "#src/features/rules/domain/registry/architecture/domain-to-infrastructure.js";
import { domainToUi } from "#src/features/rules/domain/registry/architecture/domain-to-ui.js";
import { explicitPortDependencies } from "#src/features/rules/domain/registry/architecture/explicit-port-dependencies.js";

export const moduleBoundaryMessages = {
  domainToApplication: configured(domainToApplication),
  domainToInfrastructure: configured(domainToInfrastructure),
  domainToUi: configured(domainToUi),
  applicationToInfrastructure: configured(applicationToInfrastructure),
  explicitPortDependencies: configured(explicitPortDependencies),
};
