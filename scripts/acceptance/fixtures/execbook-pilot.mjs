/** Sanitized snapshot of ExecBook's committed discovery behavior, for CI without that checkout. */
export const execbookPilotSnapshot = {
  provenance: {
    origin: "ExecBook scripts/tests/test-discovery.integration.test.mjs",
    purpose: "Preserve the test's file-move, discovery, orphan, and duplicate-gate behavior for isolated cross-repository adoption checks.",
    containsSecrets: false,
  },
  test: String.raw`/**
 * Integration scenario: load a real temporary Vitest configuration and discover
 * test files without executing them. Moving a package test must expose an orphan
 * until its owning gate's include changes, and a broad desktop include must expose
 * duplicate ownership. No production app, database or test body is executed.
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { discoverSuite, ownershipProblems } from '../check-test-ownership.mjs';

test('real Vitest discovery detects dropped and duplicated tests after a move', async () => {
  const root = await mkdtemp(join(tmpdir(), 'execbook-test-discovery-'));
  try {
    await mkdir(join(root, 'client/tests'), { recursive: true });
    await mkdir(join(root, 'packages/app-shell/tests'), { recursive: true });
    await writeFile(join(root, 'client/tests/map.test.ts'), 'throw new Error("Discovery must not execute test bodies");\n');
    const config = 'vitest.config.mjs';
    const writeConfig = include => writeFile(join(root, config), 'export default { test: { maxWorkers: 3, include: ' + JSON.stringify(include) + ' } };\n');
    const suite = { runtime: 'vitest', config };
    await writeConfig(['client/tests/**/*.test.ts']);
    assert.deepEqual(await discoverSuite(suite, [], root), ['client/tests/map.test.ts']);

    const moved = 'packages/app-shell/tests/map.test.ts';
    await rename(join(root, 'client/tests/map.test.ts'), join(root, moved));
    const staleSelection = await discoverSuite(suite, [], root);
    assert(ownershipProblems([moved], [{ gate: 'renderer', files: staleSelection }], () => '')
      .includes('No primary verification gate: ' + moved));

    await writeConfig(['packages/app-shell/tests/**/*.test.ts']);
    const owned = await discoverSuite(suite, [], root);
    assert.deepEqual(ownershipProblems([moved], [{ gate: 'app-shell', files: owned }], () => ''), []);

    await writeConfig(['packages/**/tests/**/*.test.ts']);
    const broad = await discoverSuite(suite, [], root);
    assert.deepEqual(ownershipProblems([moved], [{ gate: 'app-shell', files: owned }, { gate: 'desktop', files: broad }], () => ''), [
      'Overlapping verification gates: ' + moved + ' (app-shell, desktop)',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
`,
  helper: String.raw`import { resolve, relative } from 'node:path';

export function ownershipProblems(files, discoveries) {
  const owners = new Map(files.map(file => [file, []]));
  const problems = [];
  for (const { gate, files: selected } of discoveries) {
    if (selected.length === 0) problems.push('Empty verification gate: ' + gate);
    for (const file of selected) if (owners.has(file)) owners.get(file).push(gate);
  }
  for (const [file, gates] of owners) {
    if (gates.length === 0) problems.push('No primary verification gate: ' + file);
    if (gates.length > 1) problems.push('Overlapping verification gates: ' + file + ' (' + gates.join(', ') + ')');
  }
  return problems;
}

export async function discoverSuite(suite, _allFiles, root) {
  const { createVitest } = await import('vitest/node');
  const context = await createVitest('test', { root: resolve(root), config: resolve(root, suite.config), watch: false });
  try {
    if (context.config.maxWorkers !== 3) throw new Error(suite.config + ': expected maxWorkers: 3');
    return (await context.globTestSpecifications()).map(spec => relative(root, spec.moduleId).replaceAll('\\', '/'));
  } finally {
    await context.close();
  }
}
`,
  suiteTable: "export const testSuites = [];\n",
};
