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

## What counts as a production connection

- **Ports.** `API-028` follows a typed port through resolved JSX properties to a call on the receiving component. The receiver can also come from a required field destructured from a typed parameter or a resolved same-owner accessor with an explicit port return type. A port declared with the built-in `Pick` and literal keys exposes only the selected methods of the source type. An indexed call such as `source[action]()` can establish use when every possible literal key names a callable member of the same port. Provider binding is assessed separately.
- **State.** A curried Zustand initializer and a store extended with `Object.assign` can supply a definition. A subscription must still refer to the owned instance. For a memoized context object, the analyzer tracks the store field separately from sibling fields. A hook forwarding a selector to `useStore` can expose an inline selector at the component call site under `STATE-010`. Raw writes through a resolved context field remain subject to `STATE-009`.
- **Workflows.** A named machine factory can feed `createActor` directly. Starting the resulting actor or sending it an event supplies evidence for `STATE-021`.
- **Transport.** `API-029` can follow an endpoint through a local helper to an imported `httpRequest` call when the import resolves to the configured transport file. An injected parameter typed as a client or as `typeof fetch` does not identify the implementation. A local object can satisfy the same type without making a request. `API-030` separately requires a production caller of a confirmed operation.
- **Remote cache.** `API-031` needs a connection to an owned API resource. A cache options factory may receive the API instance from composition. The selected method must perform a recognized transport operation. A local database read and a query client provider alone supply no such evidence. For `API-032`, a callback passed in an object argument can establish use when the receiving function calls that parameter.

The current `server-cache` declaration requires `backend-integration` in the same scope. A port supplied by another package or process does not transfer ownership of its HTTP operation. Without a confirmed cache definition, the use check reports `not-applicable`. Inspect the definition check first.

## Return to the previous version

Restore the package versions and lockfile recorded in the checkpoint. Restore any edited declarations and sources through the repository's normal review or recovery process. Reinstall the recorded dependencies, build and run the original checks with the original selection. Keep the reports from both versions with the checkpoint so a later upgrade can reproduce the comparison.
