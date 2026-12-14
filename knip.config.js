export default {
  "workspaces": {
    ".": {
      // The distribution check runs the installed CLI files via process.execPath.
      // eslint-import-context declarations also need the type-fest peer at build time.
      "ignoreDependencies": ["@arethetypeswrong/cli", "publint", "type-fest"],
      "project": [
        "scripts/**/*.{mjs,mts,css}",
        "tests/**/*.{js,mjs,ts,mts}"
      ],
      "entry": [
        // TypeScript resolves the declarations alongside JS helpers imported by package tests.
        "scripts/**/*.d.mts",
        "tests/support/**/*.d.ts",
        "scripts/check-*.mjs",
        "scripts/baselines/*.mjs",
        "scripts/acceptance/*.mjs",
        "scripts/performance/{analysis-paired,benchmark,testing-benchmark}.mjs",
        "tests/scripts/**/*.unit.test.{js,mjs,ts,mts}",
        "tests/integration/**/*.integration.test.{js,mjs,ts,mts}"
      ]
    },
    ".monoatlas": {
      "entry": [
        "index.js"
      ],
      "project": [
        "rules/**/*.{js,css}"
      ]
    },
    "packages/analyzer": {
      "paths": { "#src/*": ["./src/*"], "#tests/*": ["./tests/*"] },
      "project": [
        "src/**/*.{ts,mts,css}",
        "tests/**/*.{ts,mts}",
        "!tests/fixtures/eslint-rules/**",
        "!tests/fixtures/shared/eslint-project/**"
      ],
      "entry": [
        "src/index.ts",
        "scripts/generate-run-events.mjs",
        "src/features/analysis/infrastructure/eslint/{evidence-formatter,lint-runner}.ts",
        "src/public/*.ts",
        "src/features/analysis/infrastructure/extensions/run-extension-check.mts",
        // Passed to Node as worker entrypoints and runner reporter arguments.
        "src/features/analysis/composition/consumer-worker.ts",
        "src/features/analysis/composition/workspace-provider-worker.ts",
        "src/features/analysis/infrastructure/eslint/{workspace-client-lint-worker,workspace-lint-worker}.ts",
        "src/features/testing/infrastructure/runner/{node-reporter,vitest-attempt-reporter}.ts",
        "tests/fixtures/provider-pool-worker.ts",
        "tests/**/*.test.{ts,mts}"
      ]
    },
    "packages/cli": {
      "paths": { "#cli/*": ["./src/*"] },
      "project": [
        "src/**/*.{ts,mts,css}",
        "bin/**/*.js",
        "tests/**/*.{ts,mts}"
      ],
      "entry": [
        // The executable shim loads this process entry through #cli/run-process.js.
        "src/run-process.ts",
        "src/run-cli.ts",
        "src/browser-operations.ts",
        "tests/**/*.test.{ts,mts}"
      ]
    },
    "packages/workspace-routes": {
      "project": [
        "src/**/*.{ts,css}",
        "tests/**/*.ts"
      ],
      "entry": [
        "tests/**/*.test.ts"
      ]
    },
    "apps/server": {
      "project": [
        "src/**/*.{ts,css}",
        "tests/**/*.ts"
      ],
      "entry": [
        "tests/**/*.test.ts"
      ]
    },
    "apps/web": {
      "project": [
        "src/**/*.{ts,tsx,css}",
        "tests/**/*.{ts,tsx}"
      ],
      "entry": [
        "src/app/routes/*-entry.tsx",
        "tests/src/**/*.unit.test.ts",
        "tests/e2e/*.e2e.test.ts"
      ]
    }
  },
  // CSS imports own the font and theme dependencies loaded by globals.css.
  compilers: {
    css: (text) => [...text.matchAll(/(?<=@)import[^;]+/g)].join("\n"),
  },
};
