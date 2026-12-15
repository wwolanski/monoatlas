# Repository scripts

Run commands from the repository root with a Node.js version supported by [package.json](../package.json). Start with `npm ci` and `npm run build:packages`. The root npm commands rebuild packages as needed.

| Task | Command |
| --- | --- |
| Start the web app | `npm run dev` |
| Build the website in `dist/web` | `npm run build:web` |
| Serve the built app with local operations | `npm run workspace:web` |
| Run integrated checks, including browser tests and the installed CLI | `npm run check` |
| Check a single workspace | `npm run check:monoatlas -- --owner web` or `--owner server` |
| Verify the public contract and rule registry | `npm run check:contract` |
| Verify the release evidence registry | `npm run check:readiness` |
| Require completed release evidence | `npm run check:readiness -- --require-release` |
| Verify the package archives in an isolated consumer | `npm run check:distribution` |
| Calibrate the installed testing workflow | `npm run benchmark:testing -- --output /tmp/testing.json` |
| Compare the planning and recovery tests | `npm run benchmark:change-plan -- --workers 1,2 --samples 5 --coverage both --output /tmp/plans.json` |
| Measure analyzer coverage and write LCOV | `npm run test:coverage:analyzer` |
| Measure web coverage | `npm test -- --project web --coverage` |

## Acceptance tests

Use `npm run test:acceptance -- --list` to list the installed-consumer suites.
Run one with `npm run test:acceptance -- lifecycle` or run them all in sequence with `npm run test:acceptance`. The first failure stops the run. Arguments after a suite name go to that suite.

Some suites use an offline package cache by default. Set `MONOATLAS_ACCEPTANCE_OFFLINE=0` for a fresh environment. Browser tests need Playwright Chromium. The full suite also uses Corepack, Python, the .NET SDK and PostgreSQL. See the [full CI workflow](../.github/workflows/release-verification.yml) for the tested environment.

## Maintenance

- `baselines/` contains the reference data and tools used by contract and projection tests. Review changes before regenerating files with `node scripts/baselines/registry-snapshot.mjs --write` or `node scripts/baselines/projection-baseline.mjs --write`.
- `performance/` contains the generated repository benchmark, the testing-session benchmark and a paired comparison tool. See `node scripts/performance/analysis-paired.mjs --help` for the required inputs.
- `release/` checks public contracts, package contents and release evidence. Run `node scripts/release/contract-freeze.mjs --write` only after reviewing a deliberate contract change.
