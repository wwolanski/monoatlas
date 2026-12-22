import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type { UiStyleIntegrity } from "#src/features/architecture/index.js";

type Convention = NonNullable<UiStyleIntegrity["moduleExports"]>["exportConvention"];

const configExtensions = ["ts", "mts", "cts", "js", "mjs", "cjs"];
const conventions: Readonly<Record<string, Convention>> = {
  "as-is": "as-is", camelCase: "camel-case", camelCaseOnly: "camel-case-only", dashes: "dashes", dashesOnly: "dashes-only",
};

function staticProperty(object: ts.ObjectLiteralExpression, name: string): ts.Expression | null | undefined {
  if (object.properties.some(ts.isSpreadAssignment)) return null;
  const member = object.properties.find((entry) => entry.name &&
    (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) && entry.name.text === name);
  if (!member) return undefined;
  return ts.isPropertyAssignment(member) ? member.initializer : null;
}

function recognizedPlugins(config: ts.ObjectLiteralExpression, source: ts.SourceFile): boolean {
  const plugins = staticProperty(config, "plugins");
  if (plugins === undefined) return true;
  if (!plugins || !ts.isArrayLiteralExpression(plugins)) return false;
  const reactPlugins = new Set(source.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !["@vitejs/plugin-react", "@vitejs/plugin-react-swc"].includes(statement.moduleSpecifier.text)) return [];
    return statement.importClause?.name ? [statement.importClause.name.text] : [];
  }));
  const serverHooks = new Set(["name", "configureServer", "configurePreviewServer", "apply", "enforce"]);
  return plugins.elements.every((plugin) => {
    if (ts.isCallExpression(plugin) && ts.isIdentifier(plugin.expression)) return reactPlugins.has(plugin.expression.text);
    return ts.isObjectLiteralExpression(plugin) && plugin.properties.every((entry) => entry.name &&
      (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) && serverHooks.has(entry.name.text));
  });
}

/** Read the supported static Vite CSS Modules profile without evaluating project code. */
export function observeStyleExportProfile(root: string, ownerRoot: string, convention: Convention): string[] {
  const directory = path.resolve(root, ownerRoot);
  const configs = configExtensions.map((ext) => path.join(directory, `vite.config.${ext}`)).filter((file) => fs.existsSync(file));
  const postcssNames = [".postcssrc", ".postcssrc.json", ".postcssrc.yaml", ".postcssrc.yml",
    ...configExtensions.flatMap((extension) => [`postcss.config.${extension}`, `.postcssrc.${extension}`])];
  const postcss = [...new Set([directory, root].flatMap((base) => postcssNames.map((file) => path.join(base, file))
    .filter((file) => fs.existsSync(file))))];
  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  if (postcss.length) return postcss.map((file) => `${relative(file)}: CSS Modules export transforms in PostCSS configuration have not been established.`);
  if (!configs.length) return [];
  if (configs.length !== 1) return [`${ownerRoot}: multiple Vite configuration files make the CSS Modules profile ambiguous.`];
  const file = configs[0];
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const exported = source.statements.find(ts.isExportAssignment)?.expression;
  const config = exported && ts.isCallExpression(exported) && ts.isIdentifier(exported.expression) &&
    exported.expression.text === "defineConfig" ? exported.arguments[0] : exported;
  const unknown = [`${relative(file)}: the configured CSS Modules export convention cannot be statically established.`];
  if (!config || !ts.isObjectLiteralExpression(config)) return unknown;
  if (!recognizedPlugins(config, source)) return [`${relative(file)}: Vite plugin effects on CSS Modules exports are not established.`];
  const css = staticProperty(config, "css");
  if (css !== undefined && (!css || !ts.isObjectLiteralExpression(css))) return unknown;
  if (css && staticProperty(css, "postcss") !== undefined) return unknown;
  const transformer = css && staticProperty(css, "transformer");
  if (transformer !== undefined && (!transformer || !ts.isStringLiteral(transformer) || transformer.text !== "postcss")) {
    return [`${relative(file)}: CSS Modules exports from the selected CSS transformer have not been established.`];
  }
  const modules = css && staticProperty(css, "modules");
  if (modules !== undefined && (!modules || !ts.isObjectLiteralExpression(modules))) return unknown;
  if (modules) {
    const scope = staticProperty(modules, "scopeBehaviour");
    const scopedName = staticProperty(modules, "generateScopedName");
    if (scope !== undefined && (!scope || !ts.isStringLiteral(scope) || scope.text !== "local")) return unknown;
    if (scopedName !== undefined && (!scopedName || !ts.isStringLiteral(scopedName))) return unknown;
    if (["getJSON", "globalModulePaths"].some((name) => staticProperty(modules, name) !== undefined)) return unknown;
  }
  const localsConvention = modules && staticProperty(modules, "localsConvention");
  if (localsConvention !== undefined && (!localsConvention || !ts.isStringLiteral(localsConvention))) return unknown;
  const observed = localsConvention ? conventions[localsConvention.text] : "as-is";
  return observed === convention ? [] : [`${relative(file)}: declared CSS Modules export convention ${convention} differs from the observed Vite convention ${observed ?? "unknown"}.`];
}
