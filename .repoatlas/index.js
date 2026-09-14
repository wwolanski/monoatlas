// This default extension intentionally has no RepoAtlas import. It lets
// repoatlas init and repoatlas check work from a monorepo root even when
// the CLI package is installed in a nested workspace such as client/.
export default {
  name: "repository-custom-rules",
  rules: {},
  checks: [],
};

