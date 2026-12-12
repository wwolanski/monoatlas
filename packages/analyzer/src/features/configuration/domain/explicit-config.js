export class ConfigurationContractError extends Error {
  constructor(issues) {
    super(`.monoatlas/config.yaml: incomplete or invalid explicit configuration:\n${issues.map((issue) => `- ${issue.field}: ${issue.message}`).join("\n")}`);
    this.name = "ConfigurationContractError";
    this.issues = issues;
  }
}
