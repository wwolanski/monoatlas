const quote = JSON.stringify;

/** Runtime code stays in resolved architectural roles; no path names are assumed. */
export function createReactSeedSource(design, references, sourceEntries) {
  const entries = new Map(sourceEntries.map((entry) => [entry.path, entry]));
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
    const entry = getNode(reference, "feature.public-entry");
    add(entry, null, `${entries.get(entry.path).content}\nexport { GreetingFeature } from ${quote(alias(binding))};\n`);
    imports.push(`import { GreetingFeature as Feature${index} } from ${quote(alias(entry.path))};`);
    children.push(`  createElement(Feature${index}, { key: ${quote(feature.owner)} })`);
  }
  const main = getNode(references[0], "repository.app-main");
  const styles = references[0].nodes.find((node) => node.nodeId === "repository.global-styles");
  const hasStyles = styles && entries.has(styles.path);
  add(main, null, `import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";

${imports.join("\n")}
${hasStyles ? `import ${quote(alias(styles.path))};\n` : ""}
const container = document.getElementById("root");
if (!container) throw new Error("The root element is missing from index.html.");
createRoot(container).render(createElement(StrictMode, null,
  createElement("main", null,
    createElement("h1", null, "Your RepoAtlas project"),
${children.join(",\n")}
  ),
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
