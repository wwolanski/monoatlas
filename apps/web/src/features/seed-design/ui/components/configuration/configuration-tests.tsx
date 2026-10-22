import { FileTextIcon } from "@radix-ui/react-icons";
import { clientTestingCatalog, resolveClientApplication, resolveClientTesting } from "@repoatlas/analyzer/architecture";

import { ArchitectureChoiceSelect } from "@web/shared/ui/architecture/architecture-choice-select.js";
import { SemanticMark } from "@web/shared/ui/architecture/architecture-visuals.js";

import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";

import type { ClientTestingOptions } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ConfigurationTests({ project, setClientTesting, projectionError }: ConfigurationProps): ReactElement {
  const application = resolveClientApplication(project.design.applications);
  const testing = resolveClientTesting(project.design.paths, application.testing);
  const applicationError = projectionError && (projectionError.startsWith("applications.") || projectionError.startsWith("Invalid application identity") || projectionError.includes("exactly one application")) ? projectionError : null;
  const clientFiles = project.entries.filter((entry) => entry.kind === "file" &&
    entry.path.startsWith(`${testing.root}/`) && !entry.path.startsWith(`${testing.e2eRoot}/`));
  const browserFiles = project.entries.filter((entry) => entry.kind === "file" && entry.path.startsWith(`${testing.e2eRoot}/`));
  const preview = (path: string): string | undefined => project.entries.find((entry) => entry.kind === "file" && entry.path === path)?.content;
  const config = preview(testing.configFile);
  const setup = preview(testing.setupFile);

  return <div className="configuration-tests">
    <section className="config-section module-config-section">
      {applicationError && <p className="field-error" role="alert">{applicationError}</p>}
      <div className="module-card" role="group" aria-label={clientTestingCatalog.label}>
        <div className="module-card-heading"><SemanticMark identity={{ icon: clientTestingCatalog.identity.icon, color: clientTestingCatalog.identity.accent }} /><h4>{clientTestingCatalog.label}</h4><span className="decision-scope">{clientTestingCatalog.scope}</span></div>
        <p className="module-card-description">{clientTestingCatalog.description}</p>
        <p className="field-hint">These choices belong to application <code>{application.id}</code> and affect {clientTestingCatalog.affects.join(", ")}.</p>
        {Object.entries(clientTestingCatalog.decisions).map(([key, decision]) => {
          const value = application.testing?.[key as keyof ClientTestingOptions] ?? clientTestingCatalog.defaults[key as keyof ClientTestingOptions];
          const selected = decision.options[value];
          return <div className="module-decision" key={key}>
            <div className="module-decision-heading"><span>{decision.label}</span><span className="decision-scope">{clientTestingCatalog.scope}</span></div>
            <ArchitectureChoiceSelect label={decision.label} value={value} choices={Object.entries(decision.options).map(([choice, definition]) => ({
              value: choice, label: definition.label,
            }))} onValueChange={(next) => setClientTesting(key as keyof ClientTestingOptions, next)} />
            <p className="field-hint">{selected?.description ?? decision.description}</p>
          </div>;
        })}
      </div>
      <p className="field-hint">Browser journeys stay separate under <code>{testing.e2eRoot}/</code>; they are excluded from Vitest discovery and client coverage. Package tests remain with their owning package and can choose their own environment.</p>
    </section>
    <section className="config-section">
      <h3 className="section-label">RUN COMMANDS</h3>
      <dl className="configuration-test-commands">
        {Object.entries(testing.commands).map(([name, command]) => <div key={name}><dt>{name}</dt><dd><code>{command}</code></dd></div>)}
      </dl>
    </section>
    <section className="config-section">
      <h3 className="section-label">GENERATED FILES</h3>
      <p className="field-hint"><code>{testing.root}/</code> · {clientFiles.length} client files · {browserFiles.length} browser files under <code>{testing.e2eRoot}/</code></p>
      <ul className="configuration-test-files">{clientFiles.filter((entry) => entry.path.endsWith(".test.ts") || entry.path.endsWith(".test.tsx") || entry.path.endsWith(".spec.ts") || entry.path.endsWith(".spec.tsx")).map((entry) => <li key={entry.path}><FileTextIcon aria-hidden="true" /><code>{entry.path}</code></li>)}</ul>
      <details><summary>{testing.configFile}</summary><pre><code>{config ?? "Configuration is not included in this projection."}</code></pre></details>
      <details><summary>{testing.setupFile}</summary><pre><code>{setup ?? "Setup is not included in this projection."}</code></pre></details>
    </section>
  </div>;
}
