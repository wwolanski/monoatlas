import type { ArchitectureReferenceNode } from "#src/features/architecture/index.js";
import templates from "#src/features/seed/infrastructure/generation/seed-templates.json" with { type: "json" };
export function renderSeedTemplate(
  id: string, node: Partial<Pick<ArchitectureReferenceNode, "templateVersion" | "role" | "description">>,
  values: Record<string,string> = {},
): string {
  const template = (templates.templates as Record<string, Template>)[id];
  if (!template) throw new TypeError(`Unknown seed template "${id}"`);
  if (node.templateVersion !== template.version) {
    throw new TypeError(`Seed template "${id}" version ${node.templateVersion} is unavailable (catalog has ${template.version})`);
  }
  if (template.kind === "typescript-comment") return `/**\n${template.sentences.map((sentence) => ` * ${sentence}`).join("\n")}\n */\n`;
  if (template.kind === "css-comment") return `/*\n${template.sentences.map((sentence) => ` * ${sentence}`).join("\n")}\n */\n`;
  if (template.kind === "gitkeep") return template.content.replaceAll("{{role}}", node.role!).replaceAll("{{description}}", node.description!);
  if (template.kind === "typescript-example") return template.content;
  if (template.kind === "typescript-example-template") {
    return template.content.replace(/\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g, (_: string, key: string) => {
      const value = values[key] ?? template.defaults?.[key];
      if (typeof value !== "string") throw new TypeError(`Seed template "${id}" needs a string value for "${key}".`);
      return value;
    });
  }
  throw new TypeError(`Unknown seed template kind "${String(template.kind)}"`);
}

type Template = { version: number } & (
  | { kind: "typescript-comment" | "css-comment"; sentences: string[] }
  | { kind: "gitkeep" | "typescript-example" | "typescript-example-template"; content: string; defaults?: Record<string, string> }
);
