export const TEST_CODE_EXTENSIONS = "{cjs,cts,js,jsx,mjs,mts,ts,tsx}";

const DEFAULT_TEST_FILE_PATTERNS = Object.freeze([
  `**/__tests__/**/*.${TEST_CODE_EXTENSIONS}`,
  `**/{test,tests}/**/*.${TEST_CODE_EXTENSIONS}`,
  `**/*.{test,spec}.${TEST_CODE_EXTENSIONS}`,
]);

const DEFAULT_TEST_EXTERNAL_PATTERNS = Object.freeze([
  `**/{integration,e2e,contract,contracts,acceptance}/**/*.${TEST_CODE_EXTENSIONS}`,
  `**/*.{integration,e2e,contract,acceptance}.{test,spec}.${TEST_CODE_EXTENSIONS}`,
]);

const DEFAULT_TEST_SUPPORT_PATTERNS = Object.freeze([
  `**/{fixtures,mocks,__mocks__,testing}/**/*.${TEST_CODE_EXTENSIONS}`,
]);

export const DEFAULT_TESTING_CONFIG = Object.freeze({
  roots: Object.freeze([]),
  filePatterns: DEFAULT_TEST_FILE_PATTERNS,
  externalPatterns: DEFAULT_TEST_EXTERNAL_PATTERNS,
  supportPatterns: DEFAULT_TEST_SUPPORT_PATTERNS,
});
