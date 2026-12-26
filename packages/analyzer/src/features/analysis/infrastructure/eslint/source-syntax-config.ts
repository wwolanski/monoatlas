import tseslint from "typescript-eslint";

import type { Linter } from "eslint";

/** Keep native syntax checks available after owner project selection failed.
 * No ESLint rule or typed service can obtain coverage from this scope. */
export function sourceSyntaxConfig(): Linter.Config[] {
  return [{ files: ["**/*.{ts,tsx,mts,cts}"], languageOptions: { parser: tseslint.parser } }];
}
