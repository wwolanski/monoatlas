export const FEATURE_NAME_PATTERN = "^[a-zA-Z][a-zA-Z0-9_-]*$";

export const RESERVED_FEATURE_NAMES = Object.freeze([
  "__proto__", "constructor", "prototype", "repository", "feature-template",
]);

const featureNamePattern = new RegExp(FEATURE_NAME_PATTERN);
const reservedFeatureNames = new Set(RESERVED_FEATURE_NAMES);

function isValidFeatureName(value: unknown): value is string {
  return typeof value === "string" && featureNamePattern.test(value) && !reservedFeatureNames.has(value);
}

export function assertFeatureName(value: unknown, message: string): string {
  if (!isValidFeatureName(value)) throw new TypeError(message);
  return value;
}
