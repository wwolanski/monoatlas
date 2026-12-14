# @monoatlas/cli

Install the CLI in the repository to be analyzed.

```bash
npm install --save-dev @monoatlas/cli
npm exec --no -- matlas init
npm exec --no -- matlas check
```

Use `matlas --help` for command groups and `matlas COMMAND --help` for options. The CLI handles arguments and result presentation. It delegates analysis, configuration resolution, and generation to the analyzer's public APIs.
