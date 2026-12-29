# Repository workflows

This guide covers adopting a repository into MonoAtlas and making architecture
changes through the current CLI. For command syntax, see the
[usage guide](usage.md). For architectural ownership and boundaries, see
[architecture](architecture.md).

## Adopt a repository

Start with a read-only inventory when workspace ownership is unclear.

```bash
matlas init --proposal
matlas init --proposal --format json
```

Review detected workspace roots and assign each managed application or package
explicitly. Declare excluded workspaces as unmanaged. `matlas init`
creates missing `.monoatlas/` scaffold
files and preserves existing files. Use `--no-install-scripts` to avoid adding
a package `check` script during initialization.

Review `.monoatlas/config.yaml` for the actual source, feature, package, test,
and TypeScript paths; workspace ownership; architecture declarations; tool
settings; and rule controls. The persisted configuration must be complete.
Inspect the declared and resolved models with `matlas config --proposal`.
Use `matlas config resolve --application web` to locate the source of a choice,
and edit the owning fragment for a local exception. Review a template edit
with `plan` to see which scopes inherit it. Then check the repository.

```bash
matlas check
```

Address diagnostics and investigate unassigned or unresolved locations. Run
the repository's behavior tests after the static check. The [testing guide](testing.md) describes the declared testing
system and its evidence.

## Plan an architecture change

The planner accepts a JSON request describing a supported change, such as
adding an application feature, package, server module, public package subpath,
or changing a declared architecture choice. Run `matlas help plan` to list
request kinds and `matlas help plan <kind>` for the required fields. A
request selects a target by its declared identity and uses repository-relative
paths where path inputs are supported.

Compute a plan and save the version you want to review.

```bash
matlas plan change-request.json --format text
matlas plan change-request.json --save change-plan.json
```

Planning reads the current configuration, catalog, repository state, and
affected files. It produces a versioned plan with preconditions, operations,
policy comparisons, limitations, blockers, and any work requiring manual
attention. Calculation and validation are read-only. `--save` writes the plan
to a new JSON file inside the repository, outside the planned scope.

Review all plan sections before applying. A computed plan can contain blockers
or manual tasks. Such a plan records the required work and may not be
automatically applicable. Rule and provider policy changes require separate
review.

## Validate and apply

Validate the saved plan against its integrity checks and current repository
preconditions, then dry-run the application.

```bash
matlas validate-plan change-plan.json
matlas apply change-plan.json --dry-run
```

Recompute the plan from its request if the repository has changed in a way that
makes the saved plan stale. When the preconditions remain current and all
operations are eligible, explicitly apply it.

```bash
matlas apply change-plan.json
```

Application writes the planned files and verifies eligible changes with the
enabled repository checks. Plans that retain semantic work requiring manual
completion skip that verification. Run the affected behavior tests after a
successful change to verify runtime behavior.

If the process is interrupted or verification fails, inspect the application
result and use the same plan to recover.

```bash
matlas recover-plan change-plan.json --dry-run
matlas recover-plan change-plan.json
```

Recovery checks that files owned by the interrupted operation have not drifted.
Resolve unrelated edits before recovery when they conflict with the transaction.

## Keep configuration current

The configuration declares the architecture and policy that checks evaluate.
Update those declarations deliberately as applications and packages change.
Use the planner for supported structural changes so its plan can capture
preconditions, file operations, policy effects, and validation status. After
applying a change, review `.monoatlas/config.yaml`, check the affected
workspaces, and run their behavior tests.

Use `matlas sync` for detected tooling metadata such as workspace paths,
TypeScript projects, and Knip workspaces in an existing valid declaration.
Complete the architecture declaration before syncing metadata. The
[rule guide](rules.md) describes how rule requirements and
their application are represented in policy.
