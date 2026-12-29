# @monoatlas/cli

Install the CLI in the repository to be analyzed.

```bash
npm install --save-dev @monoatlas/cli
npm exec --no -- matlas init
npm exec --no -- matlas check
```

Use `matlas --help` for command groups and `matlas COMMAND --help` for options. The CLI handles arguments and result presentation. It delegates analysis, configuration resolution, and generation to the analyzer's public APIs.

## Test execution policy

Use `matlas tests example --profile execution-policy --full` for a complete
`monoatlas.testing-system/v3` example. The contract still requires the
v2 `vitestPolicy` choice. Set it to `null` to disable the Vitest profile.
Each v3 suite also requires `executionPolicy`. A null suite policy disables
the extra execution requirements. The managed Vitest checks remain active
when the repository selected that profile. With the Vitest profile off,
Vitest suites must use a null suite policy.

Start a Vitest suite with this fragment and measure before raising the cap.

```yaml
executionPolicy:
  environmentProof: project
  maxWorkers: 1
  maxConcurrency: 2
  budget: null
environmentVariables:
  MONOATLAS_TEST_WORKERS: { classification: public, required: false }
  MONOATLAS_CI_TEST_WORKERS: { classification: public, required: false }
```

| Runner | Evidence and limits |
| --- | --- |
| Vitest 5.1.2 | The reporter records project settings. Choose `module` to require an environment observation for each selected file, `project` for the project default or `none` for neither. A jsdom test does not run in a browser. |
| Node test runner | The adapter sets `--test-concurrency` for files. Use `environmentProof: none` and `maxConcurrency: null`. |
| Playwright | The adapter sets `--workers`. Use the same restrictions as Node. Give each run private services, browser state and output directories. |
| External bridge | Keep `executionPolicy: null`. The bridge reports its capabilities and retains its own scheduling. |

The optional memory model uses `budget: { reserveCpu: 1, reserveMiB: 2048, workerMiB: 1536 }`
as an example. Measure the entire process tree including child tools. Reserve
memory for the OS and services. The effective count is the smallest of the
CPU slots after reserve (at least one), whole memory slots and declared,
operator and CI caps. A known shortfall stops preparation. Unknown available
memory with an active budget selects one worker and emits a warning. A heap
limit applies to one runtime and cannot enforce a machine-wide memory budget.

For simultaneous tasks, allocate capacity in the parent first. The Node
entry `@monoatlas/analyzer/testing` exports `readTestBudgetInputs`,
`resolveTestBudget` and `validateTestBudgetAllocations`. Validate the combined
worker count, memory including service overhead, database connections,
browser instances and children. Pass each allocation as a smaller
`MONOATLAS_TEST_WORKERS` or isolate the tasks in separate containers. The
calculation is an estimate. It does not reserve RAM across unrelated agents.

### Diagnosing a run

1. Run `matlas tests inspect --file PATH --format json --full`. Check every
   matching entry in `suitePlans`. Its patterns, variants, prerequisites and
   gates explain the selection. Resolve ambiguous ownership before running.
2. Follow the variant command in `repairCommands`. Inspect `budgetPreview`
   for the current host and `recordedBudgets` for the previous allocation.
   Neither is a process count. Module durations can overlap within a shard.
3. Run `matlas check`, then `matlas tests run --gate ID` and
   `matlas tests verify --gate ID`. Use `--force` on the gate run for a fresh
   measurement. The generated default gate is `generated-primary` when a
   test gate was created. Always use the actual gate from inspection.
4. Exit 1 means a violation or failed test. Exit 2 indicates a configuration
   or execution error. Exit 3 requires complete, current, trusted evidence.
   Inspect the rule ID, expected and observed values and reason. A JSON
   import alone cannot establish trust. The gate needs a complete shard group
   for each variant and current inputs. A focused test cannot replace it.

In an active v3 Vitest profile, TEST-050, TEST-051 and TEST-052 check
recognized concurrent clock, global and working-directory mutations,
including inherited concurrency. Inject local dependencies or use a
sequential test with guaranteed cleanup. VITEST-040 warns about misplaced
hoisted APIs. Move only independent mocks to module scope. Use a
case-scoped alternative when setup depends on case state. TEST-047 remains
a warning about file parallelism. TEST-053, TEST-054 and TEST-055 assess
environment, worker and case-concurrency proof separately. Path exceptions
apply only to file checks. Dynamic targets or unknown helper behavior can
remain unresolved. Review limitations and reproduce suspected races with
one worker and the normal budget.

### Upgrading

Keep v1 or v2 to retain its existing semantics. Preview `matlas tests migrate`
and inspect the changed fields and newly active checks. The preserving plan
sets new suite policies to null and represents the missing v1 profile as
null. A v2 profile remains active and gains the v3 static checks.
Use `--profile recommended` to preview an explicit one-worker proposal.
Review the changes before adding `--apply`. Save the previous files in
version control. To roll back, restore only the planned files and rerun
the check and gate commands for the restored declaration.


## Repository configuration

New repositories use architecture configuration v4 with profile defaults and
one file per application or package. `matlas config layout` checks the file
tree. `matlas config resolve --application web --feature catalog` shows an
effective choice and where it is declared. Preview upgrades with
`matlas config migrate --to 4` before applying them. See the [usage guide](../../docs/CURRENT_STATE/usage.md#configuration).
