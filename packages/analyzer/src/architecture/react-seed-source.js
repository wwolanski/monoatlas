import { renderSeedImportBlock, renderSeedModuleImports } from "#src/architecture/seed-import-order.js";

const quote = JSON.stringify;

/** Runtime code stays in resolved architectural roles; no path names are assumed. */
export function createReactSeedSource(design, references, sourceEntries, runtime = {}) {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
  const bindingsByOwner = new Map();
  for (const binding of runtime.bindings ?? []) {
    const bindings = bindingsByOwner.get(binding.owner) ?? [];
    bindings.push(binding);
    bindingsByOwner.set(binding.owner, bindings);
  }
  const providers = runtime.providers ?? [];
  const featureProviders = new Map();
  for (const provider of runtime.featureProviders ?? []) {
    featureProviders.set(provider.owner, [...(featureProviders.get(provider.owner) ?? []), provider]);
  }
  const examplesByOwner = new Map();
  for (const example of runtime.examples ?? []) {
    const examples = examplesByOwner.get(example.owner) ?? [];
    examples.push(example);
    examplesByOwner.set(example.owner, examples);
  }
  const output = [];
  const testSubjects = [];
  const alias = (name) => {
    if (!name.startsWith(`${design.paths.source}/`)) {
      throw new TypeError("react-vite requires feature paths inside paths.source so the @/* alias covers application imports.");
    }
    return `@/${name.slice(design.paths.source.length + 1).replace(/\.tsx?$/, ".js")}`;
  };
  const add = (node, filename, content) => {
    const name = filename ? `${node.path}/${filename}` : node.path;
    const previous = entries.get(name);
    if (filename && previous) throw new TypeError(`React runtime file conflicts with a selected seed file: ${name}.`);
    output.push({ ...node, path: name, kind: "file", technical: false, content,
      nodeId: filename ? `${node.nodeId}.react-${filename.replaceAll(".", "-")}` : node.nodeId,
      contentKind: "example", required: filename ? false : node.required,
      presence: filename ? "optional" : node.presence, open: false, allowFiles: false,
      templateId: "seed.runtime.react-vite", templateVersion: 1,
      reason: { code: "runtime-example", message: "Editable React starter; the checker does not require this example's filenames or business behavior." } });
    return name;
  };
  const getNode = (reference, id) => {
    const node = reference.nodes.find((entry) => entry.nodeId === id);
    if (!node || !entries.has(node.path)) throw new TypeError(`The React application needs seed node "${id}". Include it in the seed selection to generate the application.`);
    return node;
  };
  const imports = [];
  const children = [];
  const repositoryExamples = runtime.repositoryExamples ?? [];
  for (const example of repositoryExamples) {
    imports.push(`import { ${example.exportName} } from ${quote(alias(example.path))};`);
  }
  const repositoryChildren = repositoryExamples.map((example) => `    createElement(${example.exportName}, null)`);
  const providerNames = providers.map((provider, index) => `SeedProvider${index}`);
  providers.forEach((provider, index) => {
    imports.push(`import { ${provider.exportName} as ${providerNames[index]} } from ${quote(alias(provider.path))};`);
  });
  for (const [index, reference] of references.entries()) {
    const feature = getNode(reference, "feature.boundary");
    const domain = getNode(reference, "feature.domain");
    const ui = getNode(reference, "feature.ui-components");
    const composition = getNode(reference, "feature.composition");
    const operations = reference.nodes.find((node) => node.kind === "directory" &&
      node.role === "application" && node.allowFiles && /application-(?:use-cases|write)$/.test(node.nodeId));
    if (!operations) throw new TypeError("react-vite needs a resolved application operation directory.");
    const stateProviders = featureProviders.get(feature.owner) ?? [];
    const featureProvider = stateProviders.find((provider) => provider.bindingPath);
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
    const nativeOnly = stateProviders.length === 1 && Boolean(featureProvider);
    const scopeName = nativeOnly ? "FeatureUiStateScope" : "FeatureStateScope";
    const scopeImports = renderSeedImportBlock(stateProviders.map((provider) =>
      [alias(provider.path), `import { ${provider.exportName} } from ${quote(alias(provider.path))};`]),
    [["react", 'import type { ReactElement, ReactNode } from "react";']]);
    const stateScope = stateProviders.length ? {
      path: add(composition, nativeOnly ? "ui-state-scope.tsx" : "state-scope.tsx", `${scopeImports}

interface ${scopeName}Props {
  children?: ReactNode;
}

export function ${scopeName}({ children }: ${scopeName}Props): ReactElement {
  return ${stateProviders.reduceRight((child, provider) => `<${provider.exportName}>${child}</${provider.exportName}>`, "{children}")};
}
`),
      exportName: scopeName,
    } : null;
    const entry = getNode(reference, "feature.public-entry");
    testSubjects.push({ owner: feature.owner, model, operation, component, stateScope });
    const runtimeExports = featureBindings.flatMap(({ publicExports = [] }) => publicExports)
      .map(({ exportName, path }) => `export { ${exportName} } from ${quote(alias(path))};\n`).join("");
    const stateScopeExport = stateScope
      ? `export { ${stateScope.exportName} } from ${quote(alias(stateScope.path))};\n` : "";
    add(entry, null, `${entries.get(entry.path).content}\nexport { GreetingFeature } from ${quote(alias(binding))};\n${stateScopeExport}${runtimeExports}`);
    const featureExports = [`GreetingFeature as Feature${index}`];
    const featureChildren = [`    createElement(Feature${index}, { key: ${quote(feature.owner)} })`];
    featureBindings.forEach(({ exportName, key }, bindingIndex) => {
      const localName = `Runtime${index}_${bindingIndex}`;
      featureExports.push(`${exportName} as ${localName}`);
      featureChildren.push(`    createElement(${localName}, { key: ${quote(key ?? `${feature.owner}-${exportName}`)} })`);
    });
    if (stateScope) {
      const localName = `FeatureStateScope${index}`;
      featureExports.push(`${stateScope.exportName} as ${localName}`);
      children.push(`  createElement(${localName}, { key: ${quote(`${feature.owner}-ui-state`)} },\n${featureChildren.join(",\n")}\n  )`);
    } else {
      children.push(...featureChildren.map((child) => child.trimStart()));
    }
    imports.push(`import { ${featureExports.join(", ")} } from ${quote(alias(entry.path))};`);
  }
  const main = getNode(references[0], "repository.app-main");
  const styles = references[0].nodes.find((node) => node.nodeId === "repository.global-styles");
  const hasStyles = styles && entries.has(styles.path);
  const mainImports = renderSeedModuleImports(imports);
  const mainContent = `createElement("main", null,
    createElement("h1", null, "Your RepoAtlas project"),
${[...repositoryChildren, ...children].join(",\n")}
  )`;
  const applicationContent = providerNames.reduceRight((child, name) =>
    `createElement(${name}, null, ${child})`, mainContent);
  add(main, null, `import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";

${mainImports}
${hasStyles ? `import ${quote(alias(styles.path))};\n` : ""}
const container = document.getElementById("root");
if (!container) throw new Error("The root element is missing from index.html.");
createRoot(container).render(createElement(StrictMode, null,
  ${applicationContent},
));
`);
  if (hasStyles) add(styles, null, `:root { font-family: system-ui, sans-serif; color: #182535; background: #f4f7fb; }
body { margin: 0; }
main { max-width: 48rem; margin: 4rem auto; padding: 2rem; }
section { margin-block: 2rem; padding: 1.5rem; background: white; border: 1px solid #d2dae6; border-radius: .75rem; }
form { display: grid; gap: .75rem; }
input, button { font: inherit; padding: .65rem; border: 1px solid #8c9eb4; border-radius: .3rem; }
button { background: #224f90; color: white; cursor: pointer; }
[role="alert"] { color: #a51d2d; }
`);
  return { entries: output, main: main.path, testSubjects };
}
