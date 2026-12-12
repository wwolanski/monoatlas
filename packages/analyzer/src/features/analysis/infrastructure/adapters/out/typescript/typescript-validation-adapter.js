import { validateConsumerTypeScript } from "#src/features/analysis/infrastructure/adapters/out/typescript/consumer-compiler.js";

/** @type {import("#src/features/analysis/application/ports/out/typescript-validation-port.js").TypeScriptValidationPort} */
export const validateTypeScriptAdapter = {
  validate({ root, config, command }) {
    return validateConsumerTypeScript({ root, config, command });
  },
};
