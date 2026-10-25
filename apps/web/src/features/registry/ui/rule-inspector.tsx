import { Badge, Code, ScrollArea, Tabs, Text } from "@radix-ui/themes";
import { type ReactElement, type ReactNode } from "react";

import { EmptyState, StatusBadge } from "@web/shared/ui/fields.js";

import type { RegistryRow } from "@web/features/registry/domain/registry.types.js";
import { ruleColor } from "@web/features/registry/ui/model/registry-colors.js";
import { RuleTags } from "@web/features/registry/ui/registry-badges.js";

function RuleTab({ value, children }: { value: string; children: ReactNode }): ReactElement {
  return <Tabs.Content value={value} className="registry-tab-panel">
    <ScrollArea type="auto" scrollbars="vertical" className="registry-tab-scroll">
      <div className="registry-tab-content">{children}</div>
    </ScrollArea>
  </Tabs.Content>;
}

function ValueList({ label, values, code = false }: { label: string; values: readonly string[]; code?: boolean }) {
  if (!values?.length) return null;
  return (
    <div className="registry-detail-block">
      <Text as="div" size="1" weight="bold" className="section-label">{label}</Text>
      <ul className="registry-value-list">
        {values.map((value, index) => (
          <li key={`${label}-${index}`}>{code ? <Code size="1" className="registry-breakable">{value}</Code> : value}</li>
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
    <div className="registry-configuration">
      <div className="registry-config-path">
        <Text as="div" size="1" weight="bold" className="section-label">Rule key</Text>
        <Code size="1" className="registry-breakable">{path}</Code>
      </div>
      <div className="registry-defaults" aria-label="Default rule settings">
        <div><Text size="1" color="gray">Enabled</Text><strong>{String(defaults.enabled)}</strong></div>
        <div><Text size="1" color="gray">Severity</Text><strong>{defaults.severity}</strong></div>
        <div><Text size="1" color="gray">Exceptions</Text><strong>{defaults.exceptions.length ? defaults.exceptions.join(", ") : "None"}</strong></div>
      </div>

      <section className="registry-detail-block">
        <Text as="div" size="1" weight="bold" className="section-label">Rule options</Text>
        {optionEntries.length ? (
          <div className="registry-options">
            {optionEntries.map(([name, schema]) => (
              <article className="registry-option" key={name}>
                <div className="registry-option-heading"><Code size="1">{name}</Code><SchemaValue schema={schema} /></div>
                <Text as="p" size="1" color="gray">{schema.description ?? "Rule-specific option."}</Text>
                <Text as="p" size="1" color="gray">Type: {schema.type ?? "any"}{schema.enum ? ` · Values: ${schema.enum.join(", ")}` : ""}</Text>
              </article>
            ))}
          </div>
        ) : <Text size="2" color="gray">This rule has no additional options.</Text>}
      </section>

      {inputs.length ? (
        <section className="registry-detail-block">
          <Text as="div" size="1" weight="bold" className="section-label">Other configuration inputs</Text>
          <div className="registry-options">
            {inputs.map((input, index) => (
              <article className="registry-option" key={`${input.path}-${index}`}>
                <div className="registry-option-heading"><Code size="1" className="registry-breakable">{input.path}</Code><Badge size="1" variant="outline">{input.role}</Badge></div>
                <Text as="p" size="1" color="gray">{input.description}</Text>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {examples.length ? (
        <section className="registry-detail-block">
          <Text as="div" size="1" weight="bold" className="section-label">Configuration examples</Text>
          <div className="registry-options">
            {examples.map((example, index) => (
              <article className="registry-option" key={`${example.description}-${index}`}>
                <Text as="p" size="1">{example.description}</Text>
                <pre className="registry-json"><code>{JSON.stringify(example.config, null, 2)}</code></pre>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function RuleInspector({ row, showHeading = true }: { row: RegistryRow | null; showHeading?: boolean }): ReactElement {
  if (!row) return <EmptyState title="Select a rule">Choose a rule from the catalog to inspect its guidance and configuration.</EmptyState>;
  const integrations = [...new Set(row.executors.map((executor) => executor.integration))];
  return (
    <div className="registry-inspector-content">
      {showHeading && <div className="registry-inspector-heading">
        <Code size="2" color={ruleColor(row)} className="registry-rule-code">{row.code}</Code>
        <h2>{row.displayName}</h2>
        <Text as="p" size="2" color="gray">{row.summary}</Text>
        <RuleTags row={row} />
      </div>}
      <Tabs.Root defaultValue="overview" className="registry-inspector-tabs">
        <Tabs.List aria-label="Rule details" color={ruleColor(row)}>
          <Tabs.Trigger value="overview">Overview</Tabs.Trigger>
          <Tabs.Trigger value="configuration">Configuration</Tabs.Trigger>
          <Tabs.Trigger value="technical">Technical details</Tabs.Trigger>
        </Tabs.List>
        <RuleTab value="overview">
          <div className="registry-meta-grid">
            <div><Text as="div" size="1" weight="bold" className="section-label">Entry kind</Text><Text size="2">{row.kind === "project-validation" ? "Project validation" : "Rule"}</Text></div>
            <div><Text as="div" size="1" weight="bold" className="section-label">Family</Text><Code size="2">{row.family}</Code></div>
            <div><Text as="div" size="1" weight="bold" className="section-label">Subject</Text><Text size="2">{row.subject}</Text></div>
          </div>
          {row.reason ? <section className="registry-detail-block"><Text as="div" size="1" weight="bold" className="section-label">Why this rule exists</Text><Text as="p" size="2">{row.reason}</Text></section> : null}
          {row.details.length ? <ValueList label="Guidance" values={row.details} /> : null}
          {row.fix ? <section className="registry-detail-block"><Text as="div" size="1" weight="bold" className="section-label">Suggested fix</Text><Text as="p" size="2">{row.fix}</Text></section> : null}

        </RuleTab>
        <RuleTab value="technical">
          {row.message ? <section className="registry-detail-block"><Text as="div" size="1" weight="bold" className="section-label">Diagnostic message template</Text><Text as="p" size="2" color="gray">The checker uses this template when reporting a violation; placeholders are filled with details from the repository.</Text><pre className="registry-json">{row.message}</pre></section> : null}
          <div className="registry-meta-grid">
            <div><Text as="div" size="1" weight="bold" className="section-label">Certainty</Text><StatusBadge tone={row.certainty}>{row.certainty}</StatusBadge></div>
            <div><Text as="div" size="1" weight="bold" className="section-label">Capability</Text><Text size="2">{row.capability || "—"}</Text></div>
            <div><Text as="div" size="1" weight="bold" className="section-label">Executors</Text><Text size="2">{integrations.length ? integrations.join(", ") : "—"}</Text></div>
          </div>
          <ValueList label="Tags" values={row.tags} />
          <ValueList label="Providers" values={row.executors.map((executor) => executor.provider)} />
          <ValueList label="Lint rules" values={row.rules} code />
          <ValueList label="Source files" values={row.files} code />
        </RuleTab>
        <RuleTab value="configuration">
          <ConfigurationDetails row={row} />
        </RuleTab>
      </Tabs.Root>
    </div>
  );
}
