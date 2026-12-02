import { FileTextIcon } from "@radix-ui/react-icons";
import { clientTestingCatalog, resolveClientApplication, resolveClientTesting } from "@repoatlas/analyzer/architecture";

import { ArchitectureChoiceSelect } from "@web/shared/ui/components/architecture/architecture-choice-select.js";
import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";

import layoutStyles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@web/features/seed-design/ui/components/configuration/configuration-panel.types.js";

import type { ClientTestingOptions } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

export function ConfigurationTests({ project, setClientTesting, setClientTestingEnabled, projectionError }: Pick<ConfigurationProps, "project" | "setClientTesting" | "setClientTestingEnabled" | "projectionError">): ReactElement {
  const application = resolveClientApplication(project.design.applications);
  const enabled = application.testing !== null;
  const testing = enabled ? resolveClientTesting(project.design.paths, application.testing ?? undefined) : null;
  const testRoot = project.design.paths.tests;
  const e2eRoot = `${testRoot}/e2e`;
  const applicationError = projectionError && (projectionError.startsWith("applications.") || projectionError.startsWith("Invalid application identity") || projectionError.includes("exactly one application")) ? projectionError : null;
  const clientFiles = enabled ? project.entries.filter((entry) => entry.kind === "file" &&
    entry.path.startsWith(`${testRoot}/`) && !entry.path.startsWith(`${e2eRoot}/`)) : [];
  const browserFiles = project.entries.filter((entry) => entry.kind === "file" && entry.path.startsWith(`${e2eRoot}/`));
  const preview = (path: string): string | undefined => project.entries.find((entry) => entry.kind === "file" && entry.path === path)?.content;
  const config = testing ? preview(testing.configFile) : undefined;
  const setup = testing ? preview(testing.setupFile) : undefined;

  return <div className={`${layoutStyles["configuration-tests"]}`}>
    <section className={`${layoutStyles["configuration-section"]} ${layoutStyles["module-config-section"]}`}>
      {applicationError && <p className={layoutStyles["configuration-field-error"]} role="alert">{applicationError}</p>}
      <div className={`${layoutStyles["module-card"]}`} role="group" aria-label="React seed tests">
        <div className={`${layoutStyles["module-card-heading"]}`}><SemanticMark className={layoutStyles["configuration-semantic-mark"]} identity={{ icon: clientTestingCatalog.identity.icon, color: clientTestingCatalog.identity.accent }} /><h4>React seed tests</h4><span className={`${layoutStyles["decision-scope"]}`}>{clientTestingCatalog.scope}</span></div>
        <p className={`${layoutStyles["module-card-description"]}`}>Generate Vitest configuration and test files for this React application.</p>
        <p className={layoutStyles["configuration-field-hint"]}>These choices belong to application <code>{application.id}</code> and affect {clientTestingCatalog.affects.join(", ")}.</p>
        <button className={`${layoutStyles["capability-switch"]}`} type="button" role="switch" aria-label="Manage Vitest tests" aria-checked={enabled} onClick={() => setClientTestingEnabled(!enabled)}><span>{enabled ? "On" : "Off"}</span><span className={`${layoutStyles["switch-track"]}`} aria-hidden="true"><span className={`${layoutStyles["switch-thumb"]}`} /></span></button>
        {enabled ? <>
        {Object.entries(clientTestingCatalog.decisions).map(([key, decision]) => {
          const value = application.testing?.[key as keyof ClientTestingOptions] ?? clientTestingCatalog.defaults[key as keyof ClientTestingOptions];
          const selected = decision.options[value];
          return <div className={`${layoutStyles["module-decision"]}`} key={key}>
            <div className={`${layoutStyles["module-decision-heading"]}`}><span>{decision.label}</span><span className={`${layoutStyles["decision-scope"]}`}>{clientTestingCatalog.scope}</span></div>
            <ArchitectureChoiceSelect label={decision.label} value={value} choices={Object.entries(decision.options).map(([choice, definition]) => ({
              value: choice, label: definition.label,
            }))} onValueChange={(next) => setClientTesting(key as keyof ClientTestingOptions, next)} />
            <p className={layoutStyles["configuration-field-hint"]}>{selected?.description ?? decision.description}</p>
          </div>;
        })}
        </> : <p className={layoutStyles["configuration-field-hint"]} role="status">Vitest test management is disabled for this application. RepoAtlas will not generate or manage its Vitest files, dependencies, or commands. Browser journeys remain independently seeded under <code>{e2eRoot}/</code>.</p>}
      </div>
      <p className={layoutStyles["configuration-field-hint"]}>Browser journeys stay separate under <code>{e2eRoot}/</code>{enabled ? "; they are excluded from Vitest discovery and client coverage." : ". Their Playwright setup is managed independently."}</p>
    </section>
    {testing && <section className={`${layoutStyles["configuration-section"]}`}>
      <h3 className={layoutStyles["configuration-section-label"]}>RUN COMMANDS</h3>
      <dl className={`${layoutStyles["configuration-test-commands"]}`}>
        {Object.entries(testing.commands).map(([name, command]) => <div key={name}><dt>{name}</dt><dd><code>{command}</code></dd></div>)}
      </dl>
    </section>}
    {testing && <section className={`${layoutStyles["configuration-section"]}`}>
      <h3 className={layoutStyles["configuration-section-label"]}>GENERATED FILES</h3>
      <p className={layoutStyles["configuration-field-hint"]}><code>{testing.root}/</code> · {clientFiles.length} client files · {browserFiles.length} browser files under <code>{testing.e2eRoot}/</code></p>
      <ul data-testid="configuration-test-files" className={`${layoutStyles["configuration-test-files"]}`}>{clientFiles.filter((entry) => entry.path.endsWith(".test.ts") || entry.path.endsWith(".test.tsx") || entry.path.endsWith(".spec.ts") || entry.path.endsWith(".spec.tsx")).map((entry) => <li key={entry.path}><FileTextIcon aria-hidden="true" /><code>{entry.path}</code></li>)}</ul>
      <details><summary>{testing.configFile}</summary><pre><code>{config ?? "Configuration is not included in this projection."}</code></pre></details>
      <details><summary>{testing.setupFile}</summary><pre><code>{setup ?? "Setup is not included in this projection."}</code></pre></details>
    </section>}
    {!testing && <section className={`${layoutStyles["configuration-section"]}`}>
      <h3 className={layoutStyles["configuration-section-label"]}>BROWSER JOURNEYS</h3>
      <p className={layoutStyles["configuration-field-hint"]}><code>{e2eRoot}/</code> · {browserFiles.length} independently managed browser journey files.</p>
      <ul data-testid="configuration-test-files" className={`${layoutStyles["configuration-test-files"]}`}>{browserFiles.map((entry) => <li key={entry.path}><FileTextIcon aria-hidden="true" /><code>{entry.path}</code></li>)}</ul>
    </section>}
  </div>;
}
