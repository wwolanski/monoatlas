import { renderSeedModuleImports } from "#src/architecture/seed-import-order.js";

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
  const output = [];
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
    if (!node || !entries.has(node.path)) throw new TypeError(`react-vite needs seed node "${id}". Include it in the seed selection or choose the foundation without a runtime.`);
    return node;
  };
  const imports = [];
  const children = [];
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
    const component = add(ui, "greeting-form.tsx", `import { useId, useState } from "react";

import type { ReactElement } from "react";

interface GreetingFormProps {
  greet: (name: string) => string;
}

export function GreetingForm({ greet }: GreetingFormProps): ReactElement {
  const inputId = useId();
  const [name, setName] = useState("");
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
    const binding = add(composition, "greeting-feature.tsx", `import { greet } from ${quote(alias(operation))};
import { GreetingForm } from ${quote(alias(component))};

import type { ReactElement } from "react";

export function GreetingFeature(): ReactElement {
  return <GreetingForm greet={greet} />;
}
`);
    const featureBindings = bindingsByOwner.get(feature.owner) ?? [];
    const entry = getNode(reference, "feature.public-entry");
    const runtimeExports = featureBindings.flatMap(({ publicExports = [] }) => publicExports)
      .map(({ exportName, path }) => `export { ${exportName} } from ${quote(alias(path))};\n`).join("");
    add(entry, null, `${entries.get(entry.path).content}\nexport { GreetingFeature } from ${quote(alias(binding))};\n${runtimeExports}`);
    const featureExports = [`GreetingFeature as Feature${index}`];
    children.push(`  createElement(Feature${index}, { key: ${quote(feature.owner)} })`);
    featureBindings.forEach(({ exportName, key }, bindingIndex) => {
      const localName = `Runtime${index}_${bindingIndex}`;
      featureExports.push(`${exportName} as ${localName}`);
      children.push(`  createElement(${localName}, { key: ${quote(key ?? `${feature.owner}-${exportName}`)} })`);
    });
    imports.push(`import { ${featureExports.join(", ")} } from ${quote(alias(entry.path))};`);
  }
  const main = getNode(references[0], "repository.app-main");
  const styles = references[0].nodes.find((node) => node.nodeId === "repository.global-styles");
  const hasStyles = styles && entries.has(styles.path);
  const mainImports = renderSeedModuleImports(imports);
  const mainContent = `createElement("main", null,
    createElement("h1", null, "Your RepoAtlas project"),
${children.join(",\n")}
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
  return { entries: output, main: main.path };
}
