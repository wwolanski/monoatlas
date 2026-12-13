import fs from "node:fs";
import path from "node:path";


import { serverEffectsRule } from "#src/features/analysis/infrastructure/eslint/server-effect-facts.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import type { Settings } from "#src/features/repository/resolver.js";

import type { TSESTree } from "@typescript-eslint/utils";
import type { Rule } from "eslint";

interface Request { root: string; files: string[]; settings: Settings }
interface EffectObservation { line: number; column: number; fact: Record<string, unknown> }
interface UnknownObservation { line?: number; reason: string }
interface MetadataRecord { effects: EffectObservation[]; unknown: UnknownObservation[] }

/** Oxlint bridge that serializes syntax facts for the synchronous server scanner. */
export function createServerEffectOxlintPlugin(requestFile: URL, metadataFile: URL): { meta: { name: string; }; rules: { collect: Rule.RuleModule; }; } {
  const { root, files, settings } = JSON.parse(fs.readFileSync(requestFile, "utf8")) as Request;
  const expected = new Set(files.map((file) => path.resolve(file)));
  const observed: Record<string, MetadataRecord> = {};
  const effectiveSettings = { ...settings, resolverContext: createResolverContext() };

  const collect: Rule.RuleModule = {
    meta: { schema: [] },
    create(context) {
      const file = path.resolve(root, context.filename);
      if (!expected.has(file)) throw new Error(`Oxlint visited an unrequested server source: ${file}`);
      const effects: Array<{ node: TSESTree.Node; fact: Record<string, unknown> }> = [];
      const unknown: Array<{ node: TSESTree.Node | null; reason: string }> = [];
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
