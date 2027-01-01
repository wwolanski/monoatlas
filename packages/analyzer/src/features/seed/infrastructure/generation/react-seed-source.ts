import type { ReferenceArchitecture } from "#src/features/architecture/index.js";
import type {
  TestSubject, Binding, Example, SeedNode, SourceEntry, ClientDesign, ScopedSource, RuntimeContribution,
} from "#src/features/seed/domain/generation/generation-model.types.js";
import { renderSeedImportBlock, renderSeedModuleImports } from "#src/features/seed/domain/generation/seed-import-order.js";
import {
  exampleNodeId,
  exampleSourceMetadata,
  exampleFilename,
  starterSourceMetadata,
} from "#src/features/seed/infrastructure/generation/seed-source-metadata.js";

const quote = JSON.stringify;

function createNamedImportResolver(aliasPrefix: string, reserved: readonly string[] = []) {
  const locals = new Map<string, string>();
  const used = new Set(reserved);
  let aliasIndex = 0;
  const local = (exportName: string, source: string) => {
    const key = source + "\0" + exportName;
    const existing = locals.get(key);
    if (existing) return existing;
    let name = exportName;
    if (used.has(name)) {
      do { name = aliasPrefix + aliasIndex++; } while (used.has(name));
    }
    used.add(name);
    locals.set(key, name);
    return name;
  };
  const statement = (exportName: string, source: string, specifier: string) => {
    const name = local(exportName, source);
    return "import { " + exportName + (name === exportName ? "" : " as " + name) + " } from " + quote(specifier) + ";";
  };
  return { local, statement, hasAliases: () => aliasIndex > 0 };
}

function createReactSeedContext(design: ClientDesign, sourceEntries: readonly SourceEntry[], runtime: RuntimeContribution & { startersEnabled?: boolean; globalStyleImports?: readonly string[] }) {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const bindingsByOwner = new Map<string, Binding[]>();
  for (const binding of runtime.bindings ?? []) {
    const bindings = bindingsByOwner.get(binding.owner) ?? [];
    bindings.push(binding);
    bindingsByOwner.set(binding.owner, bindings);
  }
  const providers = runtime.providers ?? [];
  const featureProviders = new Map<string, ScopedSource[]>();
  for (const provider of runtime.featureProviders ?? []) {
    featureProviders.set(provider.owner, [...(featureProviders.get(provider.owner) ?? []), provider]);
  }
  const examplesByOwner = new Map<string, ScopedSource[]>();
  for (const example of runtime.examples ?? []) {
    const examples = examplesByOwner.get(example.owner) ?? [];
    examples.push(example);
    examplesByOwner.set(example.owner, examples);
  }
  const output: SourceEntry[] = [];
  const testSubjects: TestSubject[] = [];
  const alias = (name: string) => {
    if (!name.startsWith(`${design.paths.source}/`)) {
      throw new TypeError("react-vite requires feature paths inside paths.source so the @/* alias covers application imports.");
    }
    return `@/${name.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  };
  const collisionFiles: string[] = [];
  const mainImportsByName = createNamedImportResolver("Feature", ["createElement", "createRoot", "Fragment", "StrictMode"]);
  const namedImport = (exportName: string, path: string) =>
    mainImportsByName.statement(exportName, path, alias(path));
  const add = (node: SeedNode, filename: string | null, content: string, { example = null }: { example?: Example | null } = {}) => {
    const outputFilename = filename && example ? exampleFilename(filename) : filename;
    const name = outputFilename ? `${node.path}/${outputFilename}` : node.path;
    const previous = entries.get(name);
    if (outputFilename && previous) throw new TypeError(`React runtime file conflicts with a selected seed file: ${name}.`);
    const isBase = previous?.contentKind === "base" || node.contentKind === "base" || node.nodeId === "repository.app-main";
    const entry: SourceEntry = { ...node, path: name, kind: "file", technical: false, content,
      nodeId: outputFilename
        ? example
          ? exampleNodeId(node.nodeId, example.id, filename!)
          : `${node.nodeId}.react-${filename!.replaceAll(".", "-")}`
        : node.nodeId,
      ...(example ? exampleSourceMetadata(example, node.owner) : isBase ? {
        contentKind: "base", required: true, presence: "required",
        reason: previous?.reason ?? node.reason ?? {
          code: "required-base",
          message: "Required source entrypoint for the active React application.",
        },
      } : starterSourceMetadata()),
      open: false, allowFiles: false,
      templateId: "seed.runtime.react-vite", templateVersion: 1,
    };
    output.push(entry);
    entries.set(name, entry);
    return name;
  };
  const getNode = (reference: ReferenceArchitecture, id: string) => {
    const node = reference.nodes.find((entry) => entry.nodeId === id);
    if (!node || (node.kind === "file" && node.presence === "required" && !entries.has(node.path))) {
      throw new TypeError(`The React application needs seed node "${id}". Include it in the seed selection to generate the application.`);
    }
    return node;
  };
  const createFeatureScopes = (feature: SeedNode, composition: SeedNode, stateProviders: readonly ScopedSource[]) => {
    const groups = new Map<string, ScopedSource[]>();
    for (const provider of stateProviders) {
      const providerEntry = entries.get(provider.path);
      const exampleSet = providerEntry?.contentKind === "example" ? providerEntry.exampleSet : null;
      const key = exampleSet ? `example:${exampleSet}` : "starter";
      groups.set(key, [...(groups.get(key) ?? []), provider]);
    }
    return [...groups.entries()].map(([key, scopedProviders], index) => {
      const exampleId = key.startsWith("example:") ? key.slice("example:".length) : null;
      const example = exampleId ? { id: exampleId, owner: feature.owner } : null;
      const nativeOnly = !example && scopedProviders.length === 1 && Boolean(scopedProviders[0].bindingPath);
      const suffix = exampleId
        ? `${exampleId.split(/[^a-zA-Z0-9]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join("")}Scope`
        : nativeOnly ? "UiStateScope" : "StateScope";
      const exportName = `Feature${suffix}`;
      const filename = exampleId ? `${exampleId === "cart-state" ? "cart" : exampleId}-scope.tsx`
        : nativeOnly ? "ui-state-scope.tsx" : "state-scope.tsx";
      const scopeImportsByName = createNamedImportResolver("ScopedProvider" + index + "_", ["ReactElement", "ReactNode"]);
      const providerImports = scopedProviders.map((provider) => ({
        provider, local: scopeImportsByName.local(provider.exportName, provider.path),
      }));
      const scopeImports = renderSeedImportBlock(
        providerImports.map(({ provider }) =>
          [alias(provider.path), scopeImportsByName.statement(provider.exportName, provider.path, alias(provider.path))]),
        [["react", 'import type { ReactElement, ReactNode } from "react";']],
      );
      const scopeBody = providerImports.reduceRight((child, { local }) => `<${local}>${child}</${local}>`, "{children}");
      const path = add(composition, filename, `${scopeImports}\n\ninterface ${exportName}Props {\n  children?: ReactNode;\n}\n\nexport function ${exportName}({ children }: ${exportName}Props): ReactElement {\n  return ${scopeBody};\n}\n`, { example });
      if (scopeImportsByName.hasAliases()) collisionFiles.push(path);
      return { path, exportName, exampleSet: exampleId };
    });
  };
  return { entries, bindingsByOwner, providers, featureProviders, examplesByOwner, output, testSubjects, alias,
    collisionFiles, mainImportsByName, namedImport, add, getNode, createFeatureScopes };
}
type ReactSeedContext = ReturnType<typeof createReactSeedContext>;

function renderWithoutStarters(references: readonly ReferenceArchitecture[], runtime: RuntimeContribution, context: ReactSeedContext) {
  const { entries, providers, mainImportsByName, alias, namedImport, examplesByOwner, bindingsByOwner, featureProviders, getNode, createFeatureScopes, add, collisionFiles, output, testSubjects } = context;
    const main = references[0]?.nodes.find((node) => node.nodeId === "repository.app-main");
    if (!main || !entries.has(main.path)) throw new TypeError('The React application needs required seed node "repository.app-main".');
    const imports = [];
    const styles = references[0]?.nodes.find((node) => node.nodeId === "repository.global-styles");
    if (styles && entries.has(styles.path)) imports.push(`import ${quote(alias(styles.path))};`);
    const providerNames = providers.map((provider) => mainImportsByName.local(provider.exportName, provider.path));
    providers.forEach((provider) => {
      imports.push(namedImport(provider.exportName, provider.path));
    });
    const children = [];
    const repositoryExamples = runtime.repositoryExamples ?? [];
    for (const [index, example] of repositoryExamples.entries()) {
      const local = mainImportsByName.local(example.exportName, example.path);
      imports.push(namedImport(example.exportName, example.path));
      children.push(`createElement(${local}, { key: ${quote(`repository-${index}`)} })`);
    }
    for (const reference of references) {
      const feature = reference.nodes.find((node) => node.role === "feature");
      if (!feature) continue;
      const featureExamples = examplesByOwner.get(feature.owner) ?? [];
      const featureBindings = bindingsByOwner.get(feature.owner) ?? [];
      const featureStateProviders = featureProviders.get(feature.owner) ?? [];
      if (!featureExamples.length && !featureBindings.length && !featureStateProviders.length) continue;
      const entry = getNode(reference, "feature.public-entry");
      const composition = getNode(reference, "feature.composition");
      const featureScopes = createFeatureScopes(feature, composition, featureStateProviders);
      const publicExports = [
        ...featureBindings.flatMap((binding) => binding.publicExports ?? []),
        ...featureExamples.map(({ exportName, path }) => ({ exportName, path })),
        ...featureScopes.map(({ exportName, path }) => ({ exportName, path })),
      ];
      const runtimeExports = [...new Map(publicExports.map((item) => [`${item.exportName}:${item.path}`, item])).values()]
        .map(({ exportName, path }) => `export { ${exportName} } from ${quote(alias(path))};\n`).join("");
      if (runtimeExports) add(entry, null, `${entries.get(entry.path)!.content}\n${runtimeExports}`);
      const featureChildren = featureBindings.map((binding) => {
        const local = mainImportsByName.local(binding.exportName, entry.path);
        imports.push(namedImport(binding.exportName, entry.path));
        return `createElement(${local}, { key: ${quote(binding.key ?? `${feature.owner}-${binding.exportName}`)} })`;
      });
      const wrappedExamples = featureExamples.map((example) => {
        const local = mainImportsByName.local(example.exportName, entry.path);
        imports.push(namedImport(example.exportName, entry.path));
        return `createElement(${local}, { key: ${quote(`${feature.owner}-${example.exportName}`)} })`;
      });
      let child = `createElement(Fragment, null, ${[...featureChildren, ...wrappedExamples].join(", ")})`;
      for (const scope of featureScopes) {
        const local = mainImportsByName.local(scope.exportName, entry.path);
        imports.push(namedImport(scope.exportName, entry.path));
        child = `createElement(${local}, null, ${child})`;
      }
      children.push(child);
    }
    const rendered = `createElement("main", null,
    createElement("h1", null, "Your MonoAtlas project")${children.length ? `,\n    ${children.join(",\n    ")}` : ""}
  )`;
    const app = providerNames.reduceRight((child, name) => `createElement(${name}, null, ${child})`, rendered);
    const reactImports = children.length > 0
      ? "createElement, Fragment, StrictMode"
      : "createElement, StrictMode";
    add(main, null, `import { ${reactImports} } from "react";
import { createRoot } from "react-dom/client";

${renderSeedModuleImports(imports)}
const container = document.getElementById("root");
if (!container) throw new Error("The root element is missing from index.html.");
createRoot(container).render(createElement(StrictMode, null, ${app}));
`);
    if (mainImportsByName.hasAliases()) collisionFiles.push(main.path);
    return { entries: output, main: main.path, testSubjects, collisionFiles };
}

function renderStarterFeature(reference: ReferenceArchitecture, context: ReactSeedContext, imports: string[], children: string[]) {
  const { getNode, featureProviders, entries, add, alias, examplesByOwner, bindingsByOwner, createFeatureScopes, testSubjects, mainImportsByName } = context;
    const feature = getNode(reference, "feature.boundary");
    const domain = getNode(reference, "feature.domain");
    const ui = getNode(reference, "feature.ui-components");
    const composition = getNode(reference, "feature.composition");
    const operations = reference.nodes.find((node) => node.kind === "directory" &&
      node.role === "application" && node.allowFiles && /application-(?:use-cases|write)$/.test(node.nodeId));
    if (!operations) throw new TypeError("react-vite needs a resolved application operation directory.");
    const stateProviders = featureProviders.get(feature.owner) ?? [];
    const featureProvider = stateProviders.find((provider) => entries.get(provider.path)?.contentKind !== "example" && provider.bindingPath);
    const model = add(domain, "greeting.ts", `export function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) throw new Error("Enter a name.");
  if (name.length > 80) throw new Error("Use 80 characters or fewer.");
  return name;
}
`);
    const operation = add(operations, "greet.ts", `import { normalizeName } from ${quote(alias(model))};

export function greet(name: string): string {
  return \`Hello, \${normalizeName(name)}!\`;
}
`);
    const componentImports = renderSeedImportBlock(
      [["react", 'import { useId, useState } from "react";'],
        ...(featureProvider?.bindingPath ? [[alias(featureProvider.bindingPath), `import { useUiState } from ${quote(alias(featureProvider.bindingPath))};`]] : [])],
      [["react", 'import type { ReactElement } from "react";']],
    );
    const nameDraft = featureProvider?.bindingPath
      ? `const { draftText: name, actions } = useUiState();\n  const setName = actions.editDraft;`
      : 'const [name, setName] = useState("");';
    const component = add(ui, "greeting-form.tsx", `${componentImports}

interface GreetingFormProps {
  greet: (name: string) => string;
}

export function GreetingForm({ greet }: GreetingFormProps): ReactElement {
  const inputId = useId();
  ${nameDraft}
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return <section aria-label=${quote(`${feature.owner} greeting`)}>
    <h2>${feature.owner}</h2>
    <form onSubmit={(event) => {
      event.preventDefault();
      setMessage("");
      try {
        setMessage(greet(name));
        setError("");
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Unable to create a greeting.");
      }
    }}>
      <label htmlFor={inputId}>Name</label>
      <input id={inputId} value={name} onChange={(event) => setName(event.target.value)} />
      <button type="submit">Greet</button>
      {error && <p role="alert">{error}</p>}
      <p role="status">{message}</p>
    </form>
  </section>;
}
`);
    const featureBindings = bindingsByOwner.get(feature.owner) ?? [];
    const featureExamples = examplesByOwner.get(feature.owner) ?? [];
    const featureViewImports = renderSeedImportBlock([
      [alias(operation), `import { greet } from ${quote(alias(operation))};`],
      [alias(component), `import { GreetingForm } from ${quote(alias(component))};`],
      ...featureExamples.map(({ exportName, path }) =>
        [alias(path), `import { ${exportName} } from ${quote(alias(path))};`]),
    ], [["react", 'import type { ReactElement } from "react";']]);
    const exampleViews = featureExamples.map(({ exportName }) => `    <${exportName} />`);
    const featureView = exampleViews.length
      ? `<>\n    <GreetingForm greet={greet} />\n${exampleViews.join("\n")}\n  </>`
      : "<GreetingForm greet={greet} />";
    const binding = add(composition, "greeting-feature.tsx", `${featureViewImports}

export function GreetingFeature(): ReactElement {
  return ${featureView};
}
`);
    const featureScopes = createFeatureScopes(feature, composition, stateProviders);
    const stateScope = featureScopes[0] ?? null;
    const entry = getNode(reference, "feature.public-entry");
    testSubjects.push({ owner: feature.owner, model, operation, component, stateScope, stateScopes: featureScopes });
    const publicExports = [
      ...featureBindings.flatMap(({ publicExports = [] }) => publicExports),
      ...featureScopes,
    ];
    const runtimeExports = [...new Map(publicExports.map((item) => [`${item.exportName}:${item.path}`, item])).values()]
      .map(({ exportName, path }) => `export { ${exportName} } from ${quote(alias(path))};\n`).join("");
    add(entry, null, `${entries.get(entry.path)!.content}\nexport { GreetingFeature } from ${quote(alias(binding))};\n${runtimeExports}`);
    const featureExports = new Set<string>();
    const include = (name: string) => {
      const local = mainImportsByName.local(name, entry.path);
      featureExports.add(local === name ? name : `${name} as ${local}`);
      return local;
    };
    const featureChildren = [`    createElement(${include("GreetingFeature")}, { key: ${quote(feature.owner)} })`];
    featureBindings.forEach(({ exportName, key }) => {
      const localName = include(exportName);
      featureChildren.push(`    createElement(${localName}, { key: ${quote(key ?? `${feature.owner}-${exportName}`)} })`);
    });
    let wrappedFeature = `createElement(Fragment, null, ${featureChildren.map((child) => child.trimStart()).join(", ")})`;
    featureScopes.forEach((scope) => {
      const localName = include(scope.exportName);
      wrappedFeature = `createElement(${localName}, { key: ${quote(`${feature.owner}-${scope.exampleSet ?? "starter"}-scope`)} }, ${wrappedFeature})`;
    });
    children.push(`  ${wrappedFeature}`);
    imports.push(`import { ${[...featureExports].join(", ")} } from ${quote(alias(entry.path))};`);
}

/** Runtime code stays in resolved architectural roles; no path names are assumed. */
export function createReactSeedSource(
  design: ClientDesign, references: readonly ReferenceArchitecture[], sourceEntries: readonly SourceEntry[],
  runtime: RuntimeContribution & { startersEnabled?: boolean; globalStyleImports?: readonly string[] } = {},
): { entries: SourceEntry[]; main: string; testSubjects: TestSubject[]; collisionFiles: string[] } {
  const context = createReactSeedContext(design, sourceEntries, runtime);
  const { entries, providers, alias, collisionFiles, mainImportsByName, namedImport, add, getNode, output, testSubjects } = context;
  if (runtime.startersEnabled === false) return renderWithoutStarters(references, runtime, context);
  const imports: string[] = [];
  const children: string[] = [];
  const repositoryExamples = runtime.repositoryExamples ?? [];
  const repositoryChildren = repositoryExamples.map((example) => {
    imports.push(namedImport(example.exportName, example.path));
    return `    createElement(${mainImportsByName.local(example.exportName, example.path)}, null)`;
  });
  const providerNames = providers.map((provider) => mainImportsByName.local(provider.exportName, provider.path));
  providers.forEach((provider) => {
    imports.push(namedImport(provider.exportName, provider.path));
  });
  for (const reference of references) renderStarterFeature(reference, context, imports, children);
  const main = getNode(references[0], "repository.app-main");
  const styles = references[0].nodes.find((node) => node.nodeId === "repository.global-styles");
  const hasStyles = styles && entries.has(styles.path);
  const mainImports = renderSeedModuleImports(imports);
  const mainContent = `createElement("main", null,
    createElement("h1", null, "Your MonoAtlas project"),
${[...repositoryChildren, ...children].join(",\n")}
  )`;
  const applicationContent = providerNames.reduceRight((child, name) =>
    `createElement(${name}, null, ${child})`, mainContent);
  add(main, null, `import { createElement, Fragment, StrictMode } from "react";
import { createRoot } from "react-dom/client";

${mainImports}
${hasStyles ? `import ${quote(alias(styles.path))};\n` : ""}
const container = document.getElementById("root");
if (!container) throw new Error("The root element is missing from index.html.");
createRoot(container).render(createElement(StrictMode, null,
  ${applicationContent},
));
`);
  if (hasStyles) {
    const fragmentImports = (runtime.globalStyleImports ?? []).map((name) => {
      if (name.slice(0, name.lastIndexOf("/")) !== styles.path.slice(0, styles.path.lastIndexOf("/"))) {
        throw new TypeError("Global style fragments must be colocated with globals.css.");
      }
      return `@import "./${name.slice(name.lastIndexOf("/") + 1)}";`;
    });
    add(styles, null, `${fragmentImports.length ? `${fragmentImports.join("\n")}\n\n` : ""}:root { font-family: system-ui, sans-serif; color: #182535; background: #f4f7fb; }
body { margin: 0; }
main { max-width: 48rem; margin: 4rem auto; padding: 2rem; }
section { margin-block: 2rem; padding: 1.5rem; background: white; border: 1px solid #d2dae6; border-radius: .75rem; }
form { display: grid; gap: .75rem; }
input, button { font: inherit; padding: .65rem; border: 1px solid #8c9eb4; border-radius: .3rem; }
button { background: #224f90; color: white; cursor: pointer; }
[role="alert"] { color: #a51d2d; }
`);
  }
  if (mainImportsByName.hasAliases()) collisionFiles.push(main.path);
  return { entries: output, main: main.path, testSubjects, collisionFiles };
}
