import { resolveConfigurationChoices, type ConfigurationChoiceQuery } from "@monoatlas/analyzer/architecture";
import { readRepositoryConfig } from "@monoatlas/analyzer/config";

import type { CliResult, CommandOptions } from "#cli/cli-contract.types.js";
import { writeJson } from "#cli/presentation/write-json.js";

const ownerFlags = ["application", "package"] as const;
const unitFlags = ["feature", "module"] as const;

function query(args: readonly string[]): ConfigurationChoiceQuery {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const [option, inline, ...extra] = args[index].split("=");
    const key = option.slice(2);
    if (!option.startsWith("--") || ![...ownerFlags, ...unitFlags].some((flag) => flag === key) || extra.length || values.has(key)) {
      throw new TypeError(`Unexpected or repeated config resolve argument ${JSON.stringify(args[index])}.`);
    }
    const value = inline ?? args[++index];
    if (!value || value.startsWith("-") || value.includes("/")) throw new TypeError(`Use ${option} with a declared ID.`);
    values.set(key, value);
  }
  const owners = ownerFlags.filter((flag) => values.has(flag));
  if (owners.length !== 1) throw new TypeError("Select exactly one owner using --application or --package.");
  const units = unitFlags.filter((flag) => values.has(flag));
  if (units.length > 1) throw new TypeError("Select a single unit using --feature or --module.");
  if (owners[0] === "package" && units[0] === "module") throw new TypeError("Packages declare features. Use --feature with --package.");
  return { owner: { kind: owners[0], id: values.get(owners[0])! },
    ...(units.length ? { unit: { kind: units[0], id: values.get(units[0])! } } : {}) };
}

export function runConfigResolveCommand({ root, repositoryRoot, forwarded, format, write }: CommandOptions & { repositoryRoot?: string }): CliResult {
  try {
    const selection = query(forwarded.slice(1));
    const state = readRepositoryConfig(repositoryRoot ?? root);
    const result = resolveConfigurationChoices(state.authored ?? state.parsed, selection, state.configurationMounts);
    if (format === "json") writeJson(write, result);
    else {
      const render = ({ id, value, active, blockedBy, source, edit }: typeof result.choices[number]) => {
        const path = (location: { file: string | null; keys: readonly (string | number)[] }) => `${location.file ? location.file + "#" : ""}${location.keys.join(".")}`;
        const origin = source ? `${source.level} ${path(source)}${source.preset ? ` (${source.preset.id} v${source.preset.version})` : ""}` : "no winning declaration";
        return `${id} = ${JSON.stringify(value)}${active ? "" : ` (inactive${blockedBy.length ? `; requires ${blockedBy.join(", ")}` : ""})`} · ${origin} · edit ${path(edit)}`;
      };
      write([`${result.owner.kind} ${result.owner.id}${result.unit ? ` / ${result.unit.kind} ${result.unit.id}` : ""}`,
        ...result.choices.map(render),
        ...result.obligations.filter(({ active }) => active).map(({ extension, obligation }) =>
          `${extension} obligation (not run) · ${obligation.evidence}`),
        ...(result.template ? [`${result.template.unitKind} template`, ...result.template.choices.map(render)] : []),
      ].join("\n"));
    }
    return { command: "config", ok: true, errors: [], diagnostics: [] };
  } catch (error) {
    const issue = { code: "CONFIG_RESOLVE_ERROR", stage: "configuration", message: (error as Error).message };
    if (format === "json") writeJson(write, { apiVersion: "monoatlas.configuration-resolution/v1", ok: false, errors: [issue] });
    else write(issue.message);
    return { command: "config", ok: false, errors: [issue], diagnostics: [] };
  }
}
