import { DownloadIcon } from "@radix-ui/react-icons";
import { Button } from "@radix-ui/themes";

import { FileImportField } from "@web/shared/ui/components/file-import-field.js";
import { InlineNotice } from "@web/shared/ui/components/inline-notice.js";

import { OperationOptionsForm } from "@web/features/operations/ui/components/operation-options-form.js";
import styles from "@web/features/operations/ui/components/operations-page.module.css";
import type { OptionValues } from "@web/features/operations/ui/model/operation-form.types.js";
import type { readOperationQuery } from "@web/features/operations/ui/model/operation-query.js";
import { browserOperationCatalog } from "@web/features/operations/ui/operation-catalog.js";

import type { BrowserOperationArgument } from "@monoatlas/cli/operations";
import type { Dispatch, ReactElement, SetStateAction } from "react";

type Selection = ReturnType<typeof readOperationQuery>["selection"];
type Command = (typeof browserOperationCatalog.commands)[string];
type Form = NonNullable<Command["forms"]>[number];
type OptionEntries = [string, Command["options"][string]][];
export function OperationInputs({ selection, setSelection, testTopic, setTestTopic, helpTopic, setHelpTopic, planTopic, setPlanTopic, command, form, argsSchema, positionals, setPositionals, options, setOptions, optionEntries, setOption, usesStdin, seedInput, seedSource, changeSeed, seedEditorOpen, setSeedEditorOpen, seedLoadError, seedTooLarge, importSeed, downloadPlanExample }: {
  selection: Selection; setSelection: Dispatch<SetStateAction<Selection>>; testTopic: string; setTestTopic: (value: string) => void; helpTopic: string; setHelpTopic: (value: string) => void; planTopic: string; setPlanTopic: (value: string) => void;
  command: Command; form: Form | undefined; argsSchema: BrowserOperationArgument[]; positionals: Record<string, string>; setPositionals: Dispatch<SetStateAction<Record<string, string>>>; options: OptionValues; setOptions: Dispatch<SetStateAction<OptionValues>>; optionEntries: OptionEntries; setOption: (flag: string, value: string | boolean | string[]) => void;
  usesStdin: boolean; seedInput: string | null; seedSource: string; changeSeed: (value: string) => void; seedEditorOpen: boolean; setSeedEditorOpen: (value: boolean) => void; seedLoadError: string; seedTooLarge: boolean; importSeed: (file: File) => Promise<void>; downloadPlanExample: () => void;
}): ReactElement {
  return <>
        {selection.command === "tests" && <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="tests-operation">Testing operation</label>
          <select id="tests-operation" className={styles.selectInput} aria-label="Testing operation" value={testTopic}
            onChange={(event) => setTestTopic(event.target.value)}>
            {Object.entries(browserOperationCatalog.topics.tests).map(([id, topic]) => <option key={id} value={id}>{id} · {topic.summary}</option>)}
          </select>
        </div>}

        {selection.command === "help" && <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="help-topic">Help topic</label>
          <select id="help-topic" className={styles.selectInput} aria-label="Help topic" value={helpTopic} onChange={(event) => setHelpTopic(event.target.value)}>
            <option value="">All commands</option>
            <option value="output">Output formats</option>
            {browserOperationCatalog.topics.help.groups.map((group) => <option key={group} value={group}>{group} commands</option>)}
            {[...Object.keys(browserOperationCatalog.commands), ...Object.keys(browserOperationCatalog.topics.tests).map((name) => `tests ${name}`), ...Object.keys(browserOperationCatalog.topics.plan).map((name) => `plan ${name}`)].map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>}

        {command.forms && command.forms.length > 0 && <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="operation-form">Command form</label>
          <select id="operation-form" className={styles.selectInput} aria-label="Command form" value={form?.id}
            onChange={(event) => { setSelection({ command: selection.command, form: event.target.value }); setPositionals({}); setOptions({}); }}>
            {command.forms.map((entry) => <option key={entry.id} value={entry.id}>{entry.summary}</option>)}
          </select>
        </div>}

        {argsSchema.length > 0 && <div className={styles.fields}>
          {argsSchema.map((argument) => <label className={styles.field} key={argument.name}>
            <span className={styles.fieldLabel}>{argument.name.replace(/[<>\[\]]/g, "")} {argument.required && <span className={styles.required}>Required</span>}</span>
            {argument.repeatable
              ? <textarea className={styles.textInput} aria-label={`Argument ${argument.name.replace(/[<>\[\]]/g, "")}`} placeholder={argument.description}
                required={argument.required} value={positionals[argument.name] ?? ""}
                onChange={(event) => setPositionals((current) => ({ ...current, [argument.name]: event.target.value }))} />
              : <input className={styles.textInput} aria-label={`Argument ${argument.name.replace(/[<>\[\]]/g, "")}`}
                placeholder={argument.description} required={argument.required} value={positionals[argument.name] ?? ""}
                onChange={(event) => setPositionals((current) => ({ ...current, [argument.name]: event.target.value }))} />}
            <span className={styles.fieldHelp}>{argument.description}</span>
          </label>)}
        </div>}

        <OperationOptionsForm key={selection.command + (form?.id ?? "") + testTopic} entries={optionEntries} values={options} requiredOptions={form?.requiredOptions ?? []} onChange={setOption} />

        {usesStdin && <div className={styles.seedInput}>
          <FileImportField label={seedInput ? "Replace loaded design" : "Choose design JSON"} inputLabel="Choose seed design JSON"
            hint={seedInput ? "Current design is ready for standard input · JSON up to 4 MiB" : "Drop a repository design or paste it below · JSON up to 4 MiB"}
            onFile={(file) => void importSeed(file)} />
          <details open={seedEditorOpen} onToggle={(event) => setSeedEditorOpen(event.currentTarget.open)}><summary>{seedInput ? "View or edit loaded design" : "Paste a repository design"}</summary>
            <textarea className={styles.textInput} aria-label="Seed design JSON" value={seedSource} spellCheck={false} rows={6}
              onChange={(event) => changeSeed(event.target.value)} /></details>
          {seedLoadError ? <InlineNotice tone="error">{seedLoadError}</InlineNotice> : seedTooLarge ? <InlineNotice tone="error">Choose a design smaller than 4 MiB.</InlineNotice> : seedSource && !seedInput && <InlineNotice tone="error">Enter a valid JSON object.</InlineNotice>}
        </div>}

        {selection.command === "plan" && <section className={styles.templatePanel}>
          <label className={styles.fieldLabel} htmlFor="plan-template">Change request template</label>
          <select id="plan-template" aria-label="Change request type" className={styles.selectInput} value={planTopic} onChange={(event) => setPlanTopic(event.target.value)}>
            {Object.entries(browserOperationCatalog.topics.plan).map(([id, topic]) => <option value={id} key={id}>{topic.summary}</option>)}
          </select>
          <div className={styles.templateActions}><span>Save the example in the repository and enter its path above.</span>
            <Button size="1" variant="soft" onClick={downloadPlanExample}><DownloadIcon />Download JSON example</Button></div>
        </section>}

  </>;
}
