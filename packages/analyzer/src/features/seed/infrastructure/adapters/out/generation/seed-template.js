import templates from "#src/features/seed/infrastructure/adapters/out/generation/seed-templates.json" with { type: "json" };
export function renderSeedTemplate(id, node, values = {}) {
  const template = templates.templates[id];
  if (!template) throw new TypeError(`Unknown seed template "${id}"`);
  if (node.templateVersion !== template.version) {
    throw new TypeError(`Seed template "${id}" version ${node.templateVersion} is unavailable (catalog has ${template.version})`);
  }
  if (template.kind === "typescript-comment") return `/**\n${template.sentences.map((sentence) => ` * ${sentence}`).join("\n")}\n */\n`;
  if (template.kind === "css-comment") return `/*\n${template.sentences.map((sentence) => ` * ${sentence}`).join("\n")}\n */\n`;
  if (template.kind === "gitkeep") return template.content.replaceAll("{{role}}", node.role).replaceAll("{{description}}", node.description);
  if (template.kind === "typescript-example") return template.content;
  if (template.kind === "typescript-example-template") {
    return template.content.replace(/\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g, (_, key) => {
      const value = values[key] ?? template.defaults?.[key];
      if (typeof value !== "string") throw new TypeError(`Seed template "${id}" needs a string value for "${key}".`);
      return value;
    });
  }
  throw new TypeError(`Unknown seed template kind "${template.kind}"`);
}
