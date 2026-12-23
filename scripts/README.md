# Repository scripts

Run commands from the repository root with a Node.js version supported by [package.json](../package.json). Start with `npm ci` and `npm run build:packages`. The root npm commands rebuild packages as needed.

| Task | Command |
| --- | --- |
| Start the web app | `npm run dev` |
| Build the website in `dist/web` | `npm run build:web` |
| Serve the built app with local operations | `npm run workspace:web` |
| Run integrated checks, including browser tests and the installed CLI | `npm run check` |
| Run the GitHub CI/CD workflow locally | `npm run ci:local` |
| Check a single workspace | `npm run check:monoatlas -- --owner web` or `--owner server` |
| Verify the public contract and rule registry | `npm run check:contract` |
| Verify the release evidence registry | `npm run check:readiness` |
| Require completed release evidence | `npm run check:readiness -- --require-release` |
| Verify the package archives in an isolated consumer | `npm run check:distribution` |
| Calibrate the installed testing workflow | `npm run benchmark:testing -- --output /tmp/testing.json` |
| Compare the planning and recovery tests | `npm run benchmark:change-plan -- --workers 1,2 --samples 5 --coverage both --output /tmp/plans.json` |
| Measure analyzer coverage and write LCOV | `npm run test:coverage:analyzer` |
| Measure web coverage | `npm test -- --project web --coverage` |

## Local GitHub Actions

Use Docker to execute the repository's actual `.github/workflows/` files against the current working tree, including uncommitted changes. On Linux x86_64 the command downloads checksum-verified `act` and `actionlint` binaries into `tmp/ci-tools/` on first use. Other hosts need those tools and `flock` on `PATH` and support for Linux AMD64 containers.

| Task | Command |
| --- | --- |
| Check all workflow YAML files | `npm run ci:local -- lint` |
| Run CI/CD, including the four coverage shards and merged report | `npm run ci:local` |
| List jobs in a workflow | `npm run ci:local -- ci --list` |
| Run the quality job | `npm run ci:local -- ci --job quality` |
| Reproduce one coverage shard | `npm run ci:local -- ci --job packages --shard 2` |
| Reproduce two coverage shards in parallel | `npm run ci:local -- ci --job packages --shard 2 --shard 3` |
| Limit parallelism to two CI shards | `npm run ci:local -- ci --jobs 2` |
| Build and archive GitHub Pages | `npm run ci:local -- pages` |
| Build and verify the release ZIP | `npm run ci:local -- release --bump patch` |
| Run Linux release verification (Node 24 and Node 26) | `npm run ci:local -- verification` |
| Run all four workflows' locally executable jobs | `npm run ci:local -- all` |

The runner uses [act](https://nektosact.com/) with an Ubuntu 24.04 image, the workflows' pinned runtime versions, separate job containers, and a local artifact server for the shard reports, merged coverage, Pages and ZIP files. The container uses a regular runner user with passwordless sudo, including for PostgreSQL acceptance tests, and Docker's init process to reap orphaned child processes during process cleanup tests. It simulates a manual dispatch on `master` and takes a temporary snapshot of tracked and non-ignored working-tree files so every job sees the same inputs. Release version stamping happens inside the package job and uses the local Git tags. All four coverage shards run in parallel by default. Use `--jobs 2` to reduce resource usage or `--jobs 1` for debugging with a single shard at a time. The local CI execution copy sets the matrix parallelism independently of GitHub. `--dry-run` checks the execution plan without running tests. The command serializes runs and dry-run plans because act uses common container names. Logs and artifacts are in the printed `tmp/ci-local/run.*` directory.

The local artifact server in act 0.2.99 [does not yet accept the upload v7 protocol](https://github.com/nektos/act/issues/6022). The command maps these artifact actions to pinned, compatible upload v5 and download v7 implementations locally, including the upload used by `upload-pages-artifact`. The workflow files retain the GitHub action versions. All artifact payloads and downstream checks run in the local pipeline.

Local runs generate the coverage badge and build the Pages site and release package. GitHub publication and the remote successful-CI lookup are skipped for the local event. `all` requires the local CI workflow to pass before running release packaging. GitHub permissions, OIDC, hosted-runner differences, the remote release gate and the macOS and Windows verification lanes require actual GitHub runs. The full verification workflow also downloads browser and database prerequisites and can take several hours.

## Acceptance tests

Use `npm run test:acceptance -- --list` to list the installed-consumer suites.
Run one with `npm run test:acceptance -- lifecycle` or run them all in sequence with `npm run test:acceptance`. The first failure stops the run. Arguments after a suite name go to that suite.

Some suites use an offline package cache by default. Set `MONOATLAS_ACCEPTANCE_OFFLINE=0` for a fresh environment. Browser tests need Playwright Chromium. The full suite also uses Corepack, Python, the .NET SDK and PostgreSQL. See the [full CI workflow](../.github/workflows/release-verification.yml) for the tested environment.

## Maintenance

- `baselines/` contains the reference data and tools used by contract and projection tests. Review changes before regenerating files with `node scripts/baselines/registry-snapshot.mjs --write` or `node scripts/baselines/projection-baseline.mjs --write`.
- `performance/` contains the generated repository benchmark, the testing-session benchmark and a paired comparison tool. See `node scripts/performance/analysis-paired.mjs --help` for the required inputs.
- `release/` checks public contracts, package contents and release evidence. Run `node scripts/release/contract-freeze.mjs --write` only after reviewing a deliberate contract change.
