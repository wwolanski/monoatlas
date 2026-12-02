
import { Badge, Code, ScrollArea, Tabs, Text } from "@radix-ui/themes";
import { ArrowUpRight, Lightbulb, Wrench } from "lucide-react";
import { memo, type ReactElement, type ReactNode } from "react";

import { workspaceRoutes } from "@web/shared/lib/workspace-routes.js";
import { EmptyState, StatusBadge } from "@web/shared/ui/components/fields.js";

import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";
import { RuleTags } from "@web/features/registry/ui/components/registry-badges.js";
import styles from "@web/features/registry/ui/components/registry-page.module.css";
import { RuleIcon } from "@web/features/registry/ui/components/rule-icon.js";
import { ruleTitle } from "@web/features/registry/ui/model/registry-catalog.js";
import { ruleColor } from "@web/features/registry/ui/model/registry-colors.js";

function RuleTab({ value, children }: { value: string; children: ReactNode }): ReactElement {
  return <Tabs.Content value={value} className={styles["registry-tab-panel"]}>
    <ScrollArea type="auto" scrollbars="vertical" className={styles["registry-tab-scroll"]}>
      <div className={styles["registry-tab-content"]}>{children}</div>
    </ScrollArea>
  </Tabs.Content>;
}

function ValueList({ label, values, code = false }: { label: string; values: readonly string[]; code?: boolean }) {
  if (!values?.length) return null;
  return (
    <div className={styles["registry-detail-block"]}>
      <Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>{label}</Text>
      <ul className={styles["registry-value-list"]}>
        {values.map((value, index) => (
          <li key={`${label}-${index}`}>{code ? <Code size="1" className={styles["registry-breakable"]}>{value}</Code> : value}</li>
        ))}
      </ul>
    </div>
  );
}

function SchemaValue({ schema }: { schema: RegistryRow["configuration"]["options"][string] }) {
  if (Object.hasOwn(schema, "default")) return <Code size="1">{JSON.stringify(schema.default)}</Code>;
  if (schema["x-defaultFrom"]) return <span>From <Code size="1">{schema["x-defaultFrom"]}</Code></span>;
  return <Text size="1" color="gray">No default</Text>;
}

function ConfigurationDetails({ row }: { row: RegistryRow }) {
  const { path, defaults, options, inputs, examples } = row.configuration;
  const optionEntries = Object.entries(options ?? {});
  return (
    <div className={styles["registry-configuration"]}>
      <div className={styles["registry-config-path"]}>
        <Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Rule key</Text>
        <Code size="1" className={styles["registry-breakable"]}>{path}</Code>
      </div>
      <div className={styles["registry-defaults"]} aria-label="Default rule settings">
        <div><Text size="1" color="gray">Enabled</Text><strong>{String(defaults.enabled)}</strong></div>
        <div><Text size="1" color="gray">Severity</Text><strong>{defaults.severity}</strong></div>
        <div><Text size="1" color="gray">Exceptions</Text><strong>{defaults.exceptions.length ? defaults.exceptions.join(", ") : "None"}</strong></div>
      </div>

      <section className={styles["registry-detail-block"]}>
        <Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Rule options</Text>
        {optionEntries.length ? (
          <div className={styles["registry-options"]}>
            {optionEntries.map(([name, schema]) => (
              <article className={styles["registry-option"]} key={name}>
                <div className={styles["registry-option-heading"]}><Code size="1">{name}</Code><SchemaValue schema={schema} /></div>
                <Text as="p" size="1" color="gray">{schema.description ?? "Rule-specific option."}</Text>
                <Text as="p" size="1" color="gray">Type: {schema.type ?? "any"}{schema.enum ? ` · Values: ${schema.enum.join(", ")}` : ""}</Text>
              </article>
            ))}
          </div>
        ) : <Text size="2" color="gray">This rule has no additional options.</Text>}
      </section>

      {inputs.length ? (
        <section className={styles["registry-detail-block"]}>
          <Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Other configuration inputs</Text>
          <div className={styles["registry-options"]}>
            {inputs.map((input, index) => (
              <article className={styles["registry-option"]} key={`${input.path}-${index}`}>
                <div className={styles["registry-option-heading"]}><Code size="1" className={styles["registry-breakable"]}>{input.path}</Code><Badge size="1" variant="outline">{input.role}</Badge></div>
                <Text as="p" size="1" color="gray">{input.description}</Text>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {examples.length ? (
        <section className={styles["registry-detail-block"]}>
          <Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Configuration examples</Text>
          <div className={styles["registry-options"]}>
            {examples.map((example, index) => (
              <article className={styles["registry-option"]} key={`${example.description}-${index}`}>
                <Text as="p" size="1">{example.description}</Text>
                <pre className={styles["registry-json"]}><code>{JSON.stringify(example.config, null, 2)}</code></pre>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function inspectionUrl(form: "workspace" | "provider", providerRule?: string): string {
  const query = new URLSearchParams({ command: "inspect-rule", form });
  if (providerRule) query.set("--provider-rule", providerRule);
  return `${workspaceRoutes.operations}?${query.toString()}`;
}

export const RuleInspector = memo(function RuleInspector({ row, showHeading = true }: { row: RegistryRow | null; showHeading?: boolean }): ReactElement {
  if (!row) return <EmptyState title="Select a rule">Choose a rule from the catalog to inspect its guidance and configuration.</EmptyState>;
  const integrations = [...new Set(row.executors.map((executor) => executor.integration))];
  return (
    <div className={styles["registry-inspector-content"]}>
      {showHeading && <div className={styles["registry-inspector-heading"]}>
        <div className={styles.ruleIdentity}><RuleIcon row={row} /><Code size="2" color={ruleColor(row)} className={styles["registry-rule-code"]} data-testid="registry-rule-code">{row.code}</Code></div>
        <h2>{ruleTitle(row)}</h2>
        <RuleTags row={row} />
      </div>}
      <Tabs.Root defaultValue="overview" className={styles["registry-inspector-tabs"]}>
        <Tabs.List aria-label="Rule details" color={ruleColor(row)}>
          <Tabs.Trigger value="overview" aria-label="Overview">Overview</Tabs.Trigger>
          <Tabs.Trigger value="configuration" aria-label="Configuration">Configuration</Tabs.Trigger>
          <Tabs.Trigger value="technical" aria-label="Technical details">Technical</Tabs.Trigger>
        </Tabs.List>
        <RuleTab value="overview">
          {row.reason ? <section className={styles["registry-detail-block"]}><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}><Lightbulb size={14} aria-hidden="true" />Why this rule exists</Text><Text as="p" size="2">{row.reason}</Text></section> : null}
          {row.details.length ? <ValueList label="Guidance" values={row.details} /> : null}
          {row.fix ? <section className={styles["registry-detail-block"]}><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}><Wrench size={14} aria-hidden="true" />Suggested fix</Text><Text as="p" size="2">{row.fix}</Text></section> : null}
          <div className={styles["registry-meta-grid"]}>
            <div><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Entry kind</Text><Text size="2">{row.kind === "project-validation" ? "Project validation" : "Rule"}</Text></div>
            <div><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Family</Text><Code size="2">{row.family}</Code></div>
            <div><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Subject</Text><Text size="2">{row.subject}</Text></div>
          </div>
        </RuleTab>
        <RuleTab value="technical">
          {row.message ? <section className={styles["registry-detail-block"]}><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Diagnostic message template</Text><Text as="p" size="2" color="gray">The checker uses this template when reporting a violation; placeholders are filled with details from the repository.</Text><pre className={styles["registry-json"]}>{row.message}</pre></section> : null}
          <div className={styles["registry-meta-grid"]}>
            <div><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Certainty</Text><StatusBadge tone={row.certainty}>{row.certainty}</StatusBadge></div>
            <div><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Capability</Text><Text size="2">{row.capability || "—"}</Text></div>
            <div><Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Executors</Text><Text size="2">{integrations.length ? integrations.join(", ") : "—"}</Text></div>
          </div>
          <ValueList label="Tags" values={row.tags} />
          <ValueList label="Providers" values={row.executors.map((executor) => executor.provider)} />
          <ValueList label="Lint rules" values={row.rules} code />
          <ValueList label="Source files" values={row.files} code />
          <section className={styles["registry-detail-block"]}>
            <Text as="div" size="1" weight="bold" className={styles["registry-section-label"]}>Inspect with this repository</Text>
            <div className={styles["registry-operation-links"]}>
              <a className={styles["registry-operation-link"]} href={inspectionUrl("workspace")}>Inspect a workspace rule<ArrowUpRight size={13} aria-hidden="true" /></a>
              {row.rules.map((providerRule) => <a className={styles["registry-operation-link"]} href={inspectionUrl("provider", providerRule)} key={providerRule}>
                Inspect {providerRule}<ArrowUpRight size={13} aria-hidden="true" />
              </a>)}
            </div>
            {!row.rules.length ? <Text size="1" color="gray">Choose a workspace rule ID in Operations, or inspect a rule with the CLI from this repository.</Text> : null}
          </section>
        </RuleTab>
        <RuleTab value="configuration">
          <ConfigurationDetails row={row} />
        </RuleTab>
      </Tabs.Root>
    </div>
  );
});
