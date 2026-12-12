export default {
  "workspaces": {
    ".": {
      "project": [
        "scripts/**/*.{mjs,css}",
        "tests/**/*.js"
      ],
      "entry": [
        "scripts/check-*.mjs",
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
      "project": [
        "src/**/*.{js,mjs,css}",
        "tests/**/*.js",
        "!tests/fixtures/**"
      ],
      "entry": [
        "src/features/analysis/infrastructure/adapters/out/extensions/run-extension-check.mjs",
        "tests/**/*.test.js"
      ]
    },
    "packages/cli": {
      "project": [
        "src/**/*.{js,css}",
        "bin/**/*.js",
        "tests/**/*.js"
      ],
      "entry": [
        "tests/**/*.test.js"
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
        "tests/**/*.test.ts",
        "tests/e2e/**/*.e2e.test.ts"
      ]
    },
    "apps/explorer": {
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
