export default {
  "workspaces": {
    ".": {
      // The distribution check runs the installed CLI files via process.execPath.
      // eslint-import-context declarations also need the type-fest peer at build time.
      "ignoreDependencies": ["@arethetypeswrong/cli", "publint", "type-fest"],
      "project": [
        "scripts/**/*.{mjs,css}",
        "tests/**/*.js"
      ],
      "entry": [
        "scripts/check-*.mjs",
        "scripts/baselines/*.mjs",
        "scripts/restructuring/*.mjs",
        "tests/scripts/**/*.unit.test.js",
        "tests/integration/**/*.integration.test.js"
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
        "src/**/*.{js,mjs,ts,mts,css}",
        "tests/**/*.{js,mjs,ts,mts}",
        "!tests/fixtures/**"
      ],
      "entry": [
        "src/index.ts",
        "scripts/generate-run-events.mjs",
        "src/features/analysis/infrastructure/adapters/out/eslint/{evidence-formatter,lint-runner}.js",
        "src/public/*.{ts,js}",
        "src/features/analysis/infrastructure/adapters/out/extensions/run-extension-check.mjs",
        "tests/**/*.test.{js,mjs,ts,mts}"
      ]
    },
    "packages/cli": {
      "paths": { "#cli/*": ["./src/*"] },
      "project": [
        "src/**/*.{js,mjs,ts,mts,css}",
        "bin/**/*.js",
        "tests/**/*.{js,mjs,ts,mts}"
      ],
      "entry": [
        "src/run-cli.{js,ts}",
        "src/browser-operations.{js,ts}",
        "tests/**/*.test.{js,mjs,ts,mts}"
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
