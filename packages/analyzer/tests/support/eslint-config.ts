import type { ESLint } from "eslint";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRules(value: unknown): value is Record<string, readonly unknown[]> {
  return isRecord(value) && Object.values(value).every(Array.isArray);
}

export async function eslintConfigForFile(eslint: ESLint, file: string): Promise<{
  rules: Record<string, readonly unknown[]>; plugins: unknown; languageOptions: unknown;
}> {
  const config: unknown = await eslint.calculateConfigForFile(file);
  if (!isRecord(config) || !isRules(config.rules)) throw new Error(`Missing ESLint rules for ${file}`);
  return { rules: config.rules, plugins: config.plugins, languageOptions: config.languageOptions };
}
