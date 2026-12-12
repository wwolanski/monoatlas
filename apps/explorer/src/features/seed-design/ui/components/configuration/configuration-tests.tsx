import { clientTestingCatalog, resolveClientApplication, resolveClientTesting } from "@monoatlas/analyzer/architecture";

import { ArchitectureChoiceSelect } from "@explorer/shared/ui/components/architecture/architecture-choice-select.js";
import { SemanticMark } from "@explorer/shared/ui/components/architecture/architecture-visuals.js";

import type { ConfigurationProps } from "@explorer/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-tests.module.css";

import type { ReactElement } from "react";

const testFile = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;

export function ConfigurationTests({ project, setClientTesting, setClientTestingEnabled, projectionError }: Pick<ConfigurationProps, "project" | "setClientTesting" | "setClientTestingEnabled" | "projectionError">): ReactElement {
  const application = resolveClientApplication(project.design.applications);
  const enabled = application.testing !== null;
  const testing = enabled ? resolveClientTesting(project.design.paths, application.testing ?? undefined) : null;
  const testRoot = project.design.paths.tests;
  const e2eRoot = `${testRoot}/e2e`;
  const applicationError = projectionError && (projectionError.startsWith("applications.") || projectionError.startsWith("Invalid application identity") || projectionError.includes("exactly one application")) ? projectionError : null;
  const clientFiles = enabled ? project.entries.filter((entry) => entry.kind === "file" &&
    entry.path.startsWith(`${testRoot}/`) && !entry.path.startsWith(`${e2eRoot}/`) && testFile.test(entry.path)) : [];
  const browserFiles = project.entries.filter((entry) => entry.kind === "file" && entry.path.startsWith(`${e2eRoot}/`) && testFile.test(entry.path));
  const preview = (path: string): string | undefined => project.entries.find((entry) => entry.kind === "file" && entry.path === path)?.content;
  const config = testing ? preview(testing.configFile) : undefined;
  const setup = testing ? preview(testing.setupFile) : undefined;

  return <div className={styles.root}>
    {applicationError && <p role="alert">{applicationError}</p>}
    <section className={styles.card} aria-label="React seed tests" data-muted={!enabled || undefined}>
      <header className={styles.cardHeading}>
        <div className={styles.title}>
          <h3><SemanticMark identity={{ icon: clientTestingCatalog.identity.icon, color: clientTestingCatalog.identity.accent }} />React seed tests</h3>
          <p>Generate Vitest configuration and test files for <code>{application.id}</code>.</p>
        </div>
        <button className={styles.switch} type="button" role="switch" aria-label="Manage Vitest tests" aria-checked={enabled} onClick={() => setClientTestingEnabled(!enabled)}>
          <span>{enabled ? "On" : "Off"}</span>
        </button>
      </header>
      {enabled ? <>
        <dl className={styles.fixedOptions}>
          <div className={styles.fixedOption}><dt>Runner</dt><dd>Vitest</dd></div>
          <div className={styles.fixedOption}><dt>Layout</dt><dd>Mirrored</dd></div>
          <div className={styles.fixedOption}><dt>Environment</dt><dd>jsdom</dd></div>
        </dl>
        <div className={styles.coverage}>
          <div className={styles.coverageLabel}>Coverage
            <small>{clientTestingCatalog.decisions.coverage.options[application.testing?.coverage ?? clientTestingCatalog.defaults.coverage]?.description}</small>
          </div>
          <ArchitectureChoiceSelect label="Coverage" value={application.testing?.coverage ?? clientTestingCatalog.defaults.coverage}
            choices={Object.entries(clientTestingCatalog.decisions.coverage.options).map(([value, definition]) => ({ value, label: definition.label }))}
            onValueChange={(value) => setClientTesting("coverage", value)} />
        </div>
      </> : <p className={styles.disabled} role="status">Vitest test management is disabled for this application. Browser journeys remain independently managed under <code>{e2eRoot}/</code>.</p>}
    </section>

    {testing && <section className={styles.card} aria-label="Generated test files">
      <div className={styles.title}>
        <h3>Generated files</h3>
        <p>{clientFiles.length} application {clientFiles.length === 1 ? "test" : "tests"} · {browserFiles.length} browser {browserFiles.length === 1 ? "journey" : "journeys"}</p>
      </div>
      <details className={styles.details}>
        <summary>Test files · {clientFiles.length}</summary>
        <ul data-testid="configuration-test-files" className={styles.files}>{clientFiles.map((entry) => <li key={entry.path}><code>{entry.path}</code></li>)}</ul>
      </details>
      <details className={styles.details}>
        <summary>Browser journeys · {browserFiles.length}</summary>
        <ul className={styles.files}>{browserFiles.map((entry) => <li key={entry.path}><code>{entry.path}</code></li>)}</ul>
      </details>
      <details className={styles.details}>
        <summary>Runner configuration</summary>
        <p className={styles.browserPath}><code>{testing.configFile}</code> · <code>{testing.setupFile}</code></p>
        <pre className={styles.code}><code>{config ?? "Configuration is not included in this projection."}</code></pre>
        <pre className={styles.code}><code>{setup ?? "Setup is not included in this projection."}</code></pre>
      </details>
      <details className={styles.details}>
        <summary>Run commands</summary>
        <dl className={styles.commands}>{Object.entries(testing.commands).map(([name, command]) => <div key={name}><dt>{name}</dt><dd><code>{command}</code></dd></div>)}</dl>
      </details>
      <p className={styles.browserPath}>Browser journeys live in <code>{e2eRoot}/</code> and run separately from Vitest.</p>
    </section>}
    {!testing && <section className={styles.card} aria-label="Browser journeys">
      <div className={styles.title}><h3>Browser journeys</h3><p>Managed separately from the generated Vitest suite.</p></div>
      <p className={styles.browserPath}><code>{e2eRoot}/</code> · {browserFiles.length} files</p>
      <details className={styles.details}>
        <summary>Browser journeys · {browserFiles.length}</summary>
        <ul data-testid="configuration-test-files" className={styles.files}>{browserFiles.map((entry) => <li key={entry.path}><code>{entry.path}</code></li>)}</ul>
      </details>
    </section>}
  </div>;
}
