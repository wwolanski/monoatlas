import path from "node:path";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { moduleDependencyVisitors } from "#src/features/analysis/infrastructure/eslint/module-dependency-visitors.js";
import { sharedRulePass } from "#src/features/analysis/infrastructure/eslint/rules/architecture/shared-rule-pass.js";
import { ruleSettings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.js";
import type { Context, Listeners, Node, Rule, Settings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { libraryImportChecks } from "#src/features/architecture/contracts.js";
import { evaluateLibraryImport, type IntegrationSelection } from "#src/features/architecture/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import { featureForFile, staticModuleSpecifier } from "#src/features/repository/typescript.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

type Dispatch = (id: string, node: Node, data: Record<string, string>) => void;

function inside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function createListeners(context: Context, dispatch: Dispatch): Listeners {
  const settings = ruleSettings(context) as Settings & { libraryIntegrations?: IntegrationSelection[] };
  const integrations = settings.libraryIntegrations;
  if (!integrations?.length || (!settings.paths?.features && !settings.portableScopes)) return {};
  const cwd = context.cwd ?? process.cwd();
  const raw = context.physicalFilename ?? context.filename;
  if (typeof raw !== "string" || raw === "<input>" || raw === "<text>") return {};
  const filename = path.resolve(cwd, raw);
  if (classifyTestFile(filename, settings, cwd)) return {};
  const root = path.resolve(settings.root ?? cwd);
  const relative = path.relative(root, filename).split(path.sep).join("/");
  const scope = settings.portableScopes?.find((entry) => entry.root === "." || relative.startsWith(entry.root + "/"));
  const feature = settings.portableScopes ? scope?.root ?? null : featureForFile(filename, settings, cwd)?.name ?? null;
  if (!settings.portableScopes && !feature && !inside(path.resolve(root, settings.paths?.source ?? "src"), filename) &&
      !(settings.paths?.packages && inside(path.resolve(root, settings.paths.packages), filename))) return {};
  const visitors = moduleDependencyVisitors((source) => {
    const specifier = staticModuleSpecifier(source);
    if (specifier === null) {
      dispatch("unknown", source, {});
      return;
    }
    const result = evaluateLibraryImport(integrations, specifier, relative, feature, {
      layers: scope?.layers, portable: Boolean(settings.portableScopes), sourceOnly: Boolean(scope?.portable?.sourceRoots.length),
      react: !settings.portableScopes || scope?.portable?.extensions.react === true,
    });
    if (result) dispatch(result.ruleId, source, result.data);
  }, context);
  return {
    ...visitors,
    Program(node) { dispatch("start", node, {}); },
    ImportExpression(node) {
      if (staticModuleSpecifier(node.source) === null) dispatch("unknown", node.source, {});
      else visitors.ImportExpression(node);
    },
    "Program:exit"(node) {
      dispatch("complete", node, { sourceOnly: scope?.portable?.sourceRoots.length ? "yes" : "no" });
    },
  };
}

function rule(ruleId: string | null = null): Rule {
  return {
    meta: {
      type: "problem",
      docs: { description: ruleId === "BOUNDARY-024"
        ? "Require the imported library integration to be selected for the actual owner."
        : ruleId === "BOUNDARY-025"
          ? "Require active library integrations to be imported from an allowed architecture role."
          : "Check integration selection and role constraints for recognized library imports." },
      schema: [],
      messages: {
        "BOUNDARY-024": 'Code imports "{{packageName}}", but this integration is not selected for its actual owner. Select "{{decision}}: {{option}}" in that owner or remove the import.',
        "BOUNDARY-025": 'Code imports "{{packageName}}" from "{{file}}" in the "{{role}}" role, which is not allowed for this integration. Move it to {{allowed}} and pass a library-independent capability through the owner contract.',
      },
    },
    create(context) {
      const definition = Object.values(lintMessageRegistry.architecture).find(({ code }) => code === ruleId);
      let observation: ReturnType<typeof beginRuleObservation> | undefined;
      return sharedRulePass(context, "library-integration-imports", (dispatch) => createListeners(context, dispatch),
        (id: string, node: Node, data: Record<string, string>) => {
          if (id === "start") {
            if (definition) observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });
          } else if (id === "complete") {
            if (ruleId === "BOUNDARY-025" && data.sourceOnly === "yes") observation?.uncertain("The source root has no declared import role.");
            observation?.complete();
          } else if (id === "unknown") {
            observation?.uncertain("The dependency address is computed.");
          } else if (ruleId === null || id === ruleId) {
            if (id === "BOUNDARY-025" && data.role === "unrecognized" && ruleSettings(context).portableScopes) {
              observation?.uncertain("No declared import role matches the source file.");
            } else context.report({ node, messageId: id, data });
          }
        });
    },
  };
}

export const libraryBoundaryRules = Object.freeze(Object.fromEntries(
  Object.entries(libraryImportChecks).map(([name, id]) => [name, rule(id)]),
));

export default rule();
