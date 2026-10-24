import templates from "#src/infrastructure/generation/seed-templates.json" with { type: "json" };
export function renderSeedTemplate(id, node) {
  const template = templates.templates[id];
  if (!template) throw new TypeError(`Unknown seed template "${id}"`);
  if (node.templateVersion !== template.version) {
    throw new TypeError(`Seed template "${id}" version ${node.templateVersion} is unavailable (catalog has ${template.version})`);
  }
  if (template.kind === "typescript-comment") return `/**\n${template.sentences.map((sentence) => ` * ${sentence}`).join("\n")}\n */\n`;
  if (template.kind === "css-comment") return `/*\n${template.sentences.map((sentence) => ` * ${sentence}`).join("\n")}\n */\n`;
  if (template.kind === "gitkeep") return template.content.replaceAll("{{role}}", node.role).replaceAll("{{description}}", node.description);
  if (template.kind === "typescript-example") return template.content;
  throw new TypeError(`Unknown seed template kind "${template.kind}"`);
}
