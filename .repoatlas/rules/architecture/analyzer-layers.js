export const analyzerLayerOwners = Object.freeze({
  domain: Object.freeze(["architecture", "configuration", "rules", "diagnostics"]),
  application: Object.freeze(["analysis", "inspection", "seed", "changes", "testing"]),
  infrastructure: Object.freeze(["repository", "configuration", "eslint", "typescript", "knip", "generation", "workspace", "extensions", "testing", "testing-evidence"]),
  composition: Object.freeze([]),
  public: Object.freeze([]),
});

// Same-layer module dependencies are explicit; cross-layer direction is checked below.
export const analyzerOwnerDependencies = {
  domain: {
    architecture: [],
    configuration: ["architecture", "rules"],
    rules: ["architecture", "configuration"],
    diagnostics: [],
  },
  application: {
    analysis: [],
    inspection: [],
    seed: [],
    changes: [],
    testing: [],
  },
  infrastructure: {
    repository: ["configuration"],
    configuration: ["repository"],
    eslint: ["repository", "configuration", "extensions"],
    typescript: ["repository"],
    knip: ["repository"],
    generation: [],
    workspace: ["configuration", "generation", "repository"],
    extensions: ["repository", "configuration"],
    testing: [],
    "testing-evidence": ["testing"],
  },
};
