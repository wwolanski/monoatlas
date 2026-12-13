/** Consumer TypeScript installation validation requested by repository analysis. */
export interface TypeScriptValidationPort {
  validate(input: { root: string; config: object; command: string }): void;
}
