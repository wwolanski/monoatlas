import type { TypeScriptValidationPort } from "#src/features/analysis/application/ports/out/types/typescript-validation-port.js";
import { validateConsumerTypeScript } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.js";

export const validateTypeScriptAdapter: TypeScriptValidationPort = {
  validate({ root, config, command }) {
    return validateConsumerTypeScript({ root, config, command });
  },
};
