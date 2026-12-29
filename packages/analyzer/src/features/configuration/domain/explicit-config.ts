type ConfigurationIssue = { field: string; path?: string; message: string; code?: string; hint?: string };

export class ConfigurationContractError extends Error {
  readonly issues: readonly ConfigurationIssue[];

  constructor(issues: readonly ConfigurationIssue[]) {
    super(`.monoatlas/config.yaml: incomplete or invalid explicit configuration:\n${issues.map((issue) => `- ${issue.field}: ${issue.message}`).join("\n")}`);
    this.name = "ConfigurationContractError";
    this.issues = issues;
  }
}
