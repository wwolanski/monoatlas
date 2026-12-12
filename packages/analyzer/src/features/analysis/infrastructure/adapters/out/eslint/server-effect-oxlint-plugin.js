import fs from "node:fs";
import path from "node:path";

import { serverEffectsRule } from "#src/features/analysis/infrastructure/adapters/out/eslint/server-effect-facts.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";

/** Oxlint bridge that serializes syntax facts for the synchronous server scanner. */
export async function createServerEffectOxlintPlugin(requestFile, metadataFile) {
  const { root, files, settings } = JSON.parse(fs.readFileSync(requestFile, "utf8"));
  const expected = new Set(files.map((file) => path.resolve(file)));
  const observed = {};
  const effectiveSettings = { ...settings, resolverContext: createResolverContext() };

  const collect = {
    meta: { schema: [] },
    create(context) {
      const file = path.resolve(root, context.filename);
      if (!expected.has(file)) throw new Error(`Oxlint visited an unrequested server source: ${file}`);
      const effects = [];
      const unknown = [];
      const listeners = serverEffectsRule(effects, unknown, path.relative(root, file), root, effectiveSettings).create(context);
      return {
        ...listeners,
        "Program:exit"() {
          observed[file] = {
            effects: effects.map(({ node, fact }) => ({
              line: node.loc.start.line,
              column: node.loc.start.column + 1,
              fact,
            })),
            unknown: unknown.map(({ node, reason }) => ({
              ...(node?.loc?.start ? { line: node.loc.start.line } : {}),
              reason,
            })),
          };
        },
      };
    },
  };

  process.once("exit", () => fs.writeFileSync(metadataFile, JSON.stringify(observed)));
  return { meta: { name: "monoatlas-server-effects" }, rules: { collect } };
}
