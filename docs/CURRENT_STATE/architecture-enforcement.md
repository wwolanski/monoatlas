# Adopting architecture enforcement

An enabled implementation extension assigns work to a concrete owner. A feature with ports and adapters needs an operational port, a production caller and compatible bindings at its observed dependency points. State, workflow and backend integration need an owned definition and production use. Select an extension where the corresponding responsibility belongs.

Conventions such as a mapper or formatter directory apply when the relevant implementation exists. The architecture tree shows the allowed roles. A new seed writes the required platform files and selected content. Optional starter files require an explicit choice. Earlier saved seeds retain their original selection behavior.

## Upgrade an existing repository

1. Save a clean checkpoint with the installed package versions, lockfile, architecture declarations and source tree. Run the existing check and save its report outside the source roots.
2. Update the analyzer and CLI together. Keep the existing declarations and their inheritance. Use the same command, owner selection and rule controls when gathering the next report.
3. Use `matlas config resolve --application shop --feature orders` to see effective choices, their sources and the required evidence. Inspect the owner or its expected path to find the rule application, controls and execution status. A declaration displayed before analysis has status `not-run`.
4. Review the report and compare it with the original. Add the real implementation and production connection for an active responsibility. Where the responsibility has moved, change the relevant declaration and review the affected owners. Existing local choices can be inherited again by removing the local override.
5. Run the checks and relevant application tests. Review marker cleanup separately. Verify that every required path survives a clean checkout after removing any redundant tracked marker.

```bash
matlas check --output /tmp/monoatlas-before.json
# Update the packages and address the reported changes.
matlas check --output /tmp/monoatlas-after.json
matlas review /tmp/monoatlas-before.json /tmp/monoatlas-after.json --format json
```

Use fresh output paths for each run. A package update can change the evidence available to comparison. For a before-and-after code repair, capture both reports with the same package version and policy. Review retains the raw list of disappearing findings and qualifies it using controls, scope, coverage and freshness.

## Read execution evidence

Implementation checks use the production inventory of the declared owner. They run in `check`, `lint`, `repo` and `--checks-only` for their supported profiles. Source rules such as selector placement use the ESLint path. `--eslint-only` excludes the native implementation checks.

A complete observation can show that a definition or production connection is missing, including in an empty scope. A partly observed graph can still establish a particular relationship. A dynamic provider, unresolved type or unreadable source can leave a requirement unresolved. An execution record qualifies its precise scope and the facts the analyzer observed.

## Return to the previous version

Restore the package versions and lockfile recorded in the checkpoint. Restore any edited declarations and sources through the repository's normal review or recovery process. Reinstall the recorded dependencies, build and run the original checks with the original selection. Keep the reports from both versions with the checkpoint so a later upgrade can reproduce the comparison.
