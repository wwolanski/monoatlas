/*
 * @scenario-id monoatlas-analyzer-repository-path-selection
 * @targets package:analyzer
 * @scenario classifies paths from Git membership and nested ignore rules
 * @flow Observe repository path selection → classify files and directories → inspect rule provenance and generation inputs.
 * @expect The selection preserves tracked files, Git ignore semantics, nested reinclusion, and hard boundaries.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import fc from "fast-check";
import { afterEach, expect, it, vi } from "vitest";

import { observeRepositorySelection } from "#src/features/repository/selection.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).reverse().forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-selection-"));
  roots.push(root);
  return root;
}
function git(root: string, ...args: string[]) { execFileSync("git", ["-C", root, ...args], { stdio: "ignore" }); }

it("keeps tracked files and classifies untracked files with root and nested provenance", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.writeFileSync(path.join(root, ".gitignore"), "closed/\nopen/*\n*.generated.ts\n");
  fs.mkdirSync(path.join(root, "closed"));
  fs.writeFileSync(path.join(root, "closed", "tracked.ts"), "tracked");
  fs.writeFileSync(path.join(root, "closed", "hidden.ts"), "hidden");
  fs.mkdirSync(path.join(root, "open"));
  fs.writeFileSync(path.join(root, "open", ".gitignore"), "!sub/\n");
  fs.mkdirSync(path.join(root, "open", "sub"));
  fs.writeFileSync(path.join(root, "open", "sub", "visible.ts"), "visible");
  fs.mkdirSync(path.join(root, "nested"));
  fs.writeFileSync(path.join(root, "nested", ".gitignore"), "!keep.generated.ts\n");
  fs.writeFileSync(path.join(root, "nested", "drop.generated.ts"), "drop");
  fs.writeFileSync(path.join(root, "nested", "keep.generated.ts"), "keep");
  git(root, "add", "-f", "closed/tracked.ts");

  const selection = observeRepositorySelection(root);
  expect(selection.classify("closed/tracked.ts").reason).toBe("tracked");
  expect(selection.classify("closed/hidden.ts")).toMatchObject({ visible: false, reason: "gitignore", rule: { line: 1, pattern: "closed/" } });
  expect(selection.classify("open/sub/visible.ts")).toMatchObject({ visible: true, reason: "reincluded" });
  expect(selection.classify("nested/drop.generated.ts")).toMatchObject({ visible: false, rule: { path: path.join(root, ".gitignore"), line: 3 } });
  expect(selection.classify("nested/keep.generated.ts")).toMatchObject({ visible: true, reason: "reincluded" });
  expect(selection.ruleFiles).toContain(path.join(root, "open", ".gitignore"));
  expect(selection.ruleFiles).toContain(path.join(root, "nested", ".gitignore"));
});

it("uses filesystem matching without Git and preserves required and technical decisions", () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, ".gitignore"), "*.tmp\n");
  const selection = observeRepositorySelection(root, { requiredPaths: ["required.tmp"], ignores: ["manual/**"] });
  expect(selection.status).toBe("filesystem");
  expect(selection.classify("ordinary.tmp")).toMatchObject({ visible: false, reason: "gitignore" });
  expect(selection.classify("required.tmp")).toMatchObject({ visible: true, reason: "required-input" });
  expect(selection.classify("manual/file.ts")).toMatchObject({ visible: false, reason: "configured-ignore" });
  expect(selection.classify("node_modules/pkg/index.js")).toMatchObject({ visible: false, reason: "technical-boundary" });
  expect(selection.classify(".monoatlas/.cache/index.db")).toMatchObject({ visible: false, reason: "technical-boundary" });
});

it("uses Git paths relative to an ancestor repository and reports the real index", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.mkdirSync(path.join(root, "nested"));
  fs.writeFileSync(path.join(root, ".gitignore"), "hidden.ts\n");
  fs.writeFileSync(path.join(root, "nested", "hidden.ts"), "hidden");
  const selection = observeRepositorySelection(path.join(root, "nested"));
  expect(selection.status).toBe("git");
  expect(selection.classify("hidden.ts").visible).toBe(false);
  expect(selection.indexPaths).toHaveLength(1);
  expect(selection.indexPaths[0]).toMatch(/\.git[\\/]index$/);
});

it("keeps exact planning queries independent from current existence and detects membership changes", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.writeFileSync(path.join(root, ".gitignore"), "*.generated.ts\n");
  fs.writeFileSync(path.join(root, "same.generated.ts"), "unchanged");
  const before = observeRepositorySelection(root);
  const beforeDigest = before.digest;
  expect(before.classify("planned.generated.ts")).toMatchObject({ visible: false, reason: "gitignore" });
  expect(before.classify("required.generated.ts", { required: true })).toMatchObject({ visible: true, reason: "required-input" });
  git(root, "add", "-f", "same.generated.ts");
  const staged = observeRepositorySelection(root);
  expect(staged.digest).not.toBe(beforeDigest);
  expect(staged.classify("same.generated.ts")).toMatchObject({ visible: true, tracked: true, reason: "tracked" });
  expect(before.digest).toBe(beforeDigest);
  expect(before.classify("same.generated.ts")).toMatchObject({ visible: false, tracked: false, reason: "gitignore" });
});

it("matches wildcard, anchoring, escaping and directory-only Git patterns", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.writeFileSync(path.join(root, ".gitignore"), ["*.tmp", "/root-only.ts", "closed/", "escaped\\#name", "escaped\\ name", "trailing-space  ", "literal\\[1\\]/", "# comment"].join("\r\n"));
  for (const relative of ["a.tmp", "nested/a.tmp", "root-only.ts", "closed/child.ts", "escaped#name", "escaped name", "trailing-space", "literal[1]/child.ts"]) {
    const absolute = path.join(root, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, "candidate");
  }
  fs.writeFileSync(path.join(root, "nested", "root-only.ts"), "candidate");
  const selection = observeRepositorySelection(root);
  for (const relative of ["a.tmp", "nested/a.tmp", "root-only.ts", "closed/child.ts", "escaped#name", "escaped name", "trailing-space", "literal[1]/child.ts"]) {
    expect(selection.classify(relative).visible, relative).toBe(false);
  }
  expect(selection.classify("nested/root-only.ts").visible).toBe(true);
  const gitVisible = new Set(execFileSync("git", ["-C", root, "ls-files", "--others", "--exclude-per-directory=.gitignore", "-z"])
    .toString("utf8").split("\0").filter(Boolean));
  for (const relative of ["a.tmp", "nested/a.tmp", "root-only.ts", "nested/root-only.ts", "closed/child.ts", "escaped#name", "escaped name", "trailing-space", "literal[1]/child.ts"]) {
    expect(selection.classify(relative).visible, `Git parity for ${relative}`).toBe(gitVisible.has(relative));
  }
});

it("captures ignored nested rule files in an immutable generation", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.writeFileSync(path.join(root, ".gitignore"), "**/.gitignore\n");
  fs.mkdirSync(path.join(root, "nested"));
  const ruleFile = path.join(root, "nested", ".gitignore");
  fs.writeFileSync(ruleFile, "*.tmp\n");
  fs.writeFileSync(path.join(root, "nested", "candidate.tmp"), "candidate");
  const first = observeRepositorySelection(root);
  const firstDigest = first.digest;
  expect(first.classify("nested/candidate.tmp")).toMatchObject({ visible: false, reason: "gitignore" });
  expect(first.ruleFiles).toContain(ruleFile);

  fs.writeFileSync(ruleFile, "*.tmp\n!candidate.tmp\n");
  const second = observeRepositorySelection(root);
  expect(second.digest).not.toBe(firstDigest);
  expect(second.classify("nested/candidate.tmp")).toMatchObject({ visible: true, reason: "reincluded" });
  expect(first.digest).toBe(firstDigest);
  expect(first.classify("nested/candidate.tmp")).toMatchObject({ visible: false, reason: "gitignore" });
});

it("uses case policy from Git and ignores symlink rule files", () => {
  const root = fixture();
  git(root, "init", "-q");
  git(root, "config", "core.ignorecase", "true");
  fs.writeFileSync(path.join(root, ".gitignore"), "Build/\n");
  fs.mkdirSync(path.join(root, "build"));
  fs.writeFileSync(path.join(root, "build", "hidden.ts"), "hidden");
  const outside = fixture();
  fs.writeFileSync(path.join(outside, "rules"), "*.secret\n");
  fs.mkdirSync(path.join(root, "linked"));
  fs.symlinkSync(path.join(outside, "rules"), path.join(root, "linked", ".gitignore"));
  fs.writeFileSync(path.join(root, "linked", "visible.secret"), "visible");
  const selection = observeRepositorySelection(root);
  expect(selection.classify("build/hidden.ts").visible).toBe(false);
  expect(selection.ruleFiles).not.toContain(path.join(root, "linked", ".gitignore"));
  expect(selection.classify("linked/visible.secret").visible).toBe(true);
});

it("keeps newline filenames and linked-worktree index paths intact", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.writeFileSync(path.join(root, ".gitignore"), "hidden.ts\n");
  fs.writeFileSync(path.join(root, "base.ts"), "base");
  git(root, "add", ".gitignore", "base.ts");
  execFileSync("git", ["-C", root, "-c", "user.name=MonoAtlas Test", "-c", "user.email=test@example.invalid", "commit", "-m", "base"], { stdio: "ignore" });
  const worktree = path.join(path.dirname(root), `${path.basename(root)}-worktree`);
  roots.push(worktree);
  git(root, "worktree", "add", "-q", "-b", "selection-test-worktree", worktree);
  const unusual = "line\nbreak.ts";
  fs.writeFileSync(path.join(worktree, unusual), "visible");
  const selection = observeRepositorySelection(worktree);
  expect(selection.classify(unusual)).toMatchObject({ visible: true, tracked: false });
  expect(selection.indexPaths).toHaveLength(1);
  expect(selection.indexPaths[0]).toContain(`${path.sep}.git${path.sep}worktrees${path.sep}`);
  expect(selection.indexPaths[0]).toBe(path.join(root, ".git", "worktrees", path.basename(worktree), "index"));
});

it("keeps a conservative visible scope when Git metadata is broken", () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, ".git"), "not a valid gitdir marker\n");
  fs.writeFileSync(path.join(root, ".gitignore"), "*.tmp\n");
  const selection = observeRepositorySelection(root);
  expect(selection.status).toBe("unavailable");
  expect(selection.classify("candidate.tmp")).toMatchObject({ visible: true, reason: "unavailable" });
  expect(selection.limitations.length).toBeGreaterThan(0);
});

it("keeps visible empty directories and does not apply Git info excludes", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.mkdirSync(path.join(root, "empty"));
  fs.writeFileSync(path.join(root, ".git", "info", "exclude"), "info-only.tmp\n");
  fs.writeFileSync(path.join(root, "info-only.tmp"), "visible");
  const selection = observeRepositorySelection(root);
  expect(selection.classify("empty", { directory: true })).toMatchObject({ visible: true, reason: "visible" });
  expect(selection.classify("info-only.tmp")).toMatchObject({ visible: true, reason: "visible" });
});

it("matches Git across bounded generated rule lists and path trees", () => {
  const patterns = fc.array(fc.constantFrom(
    "*.tmp", "!keep.tmp", "pkg/", "!pkg/sub/", "**/cache/*.json", "/top.ts", "folder?/", "[ab].txt", "escaped\\#name",
  ), { minLength: 1, maxLength: 7 });
  const paths = ["drop.tmp", "keep.tmp", "pkg/a.ts", "pkg/sub/a.ts", "pkg/sub/deep/a.ts", "x/cache/data.json",
    "cache/data.json", "top.ts", "pkg/top.ts", "folder1/a.ts", "a.txt", "c.txt", "escaped#name"];
  fc.assert(fc.property(patterns, (rules) => {
    const root = fixture();
    try {
      git(root, "init", "-q");
      fs.writeFileSync(path.join(root, ".gitignore"), rules.join("\n") + "\n");
      for (const relative of paths) {
        const absolute = path.join(root, relative);
        fs.mkdirSync(path.dirname(absolute), { recursive: true });
        fs.writeFileSync(absolute, "candidate");
      }
      const selected = observeRepositorySelection(root);
      const oracle = new Set(execFileSync("git", ["-C", root, "ls-files", "--others", "--exclude-per-directory=.gitignore", "-z"])
        .toString("utf8").split("\0").filter(Boolean));
      for (const relative of paths) expect(selected.classify(relative).visible, `Git parity for ${JSON.stringify(relative)} with ${JSON.stringify(rules)}`).toBe(oracle.has(relative));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      roots.splice(roots.indexOf(root), 1);
    }
  }), { seed: 23062026, numRuns: 20 });
});

it("observes initialized nested repositories through their own Git context", () => {
  const root = fixture();
  const nested = fixture();
  git(nested, "init", "-q");
  fs.writeFileSync(path.join(nested, ".gitignore"), "nested.tmp\n");
  fs.writeFileSync(path.join(nested, "present.ts"), "present");
  git(nested, "add", ".gitignore", "present.ts");
  execFileSync("git", ["-C", nested, "-c", "user.name=MonoAtlas Test", "-c", "user.email=test@example.invalid", "commit", "-m", "nested"], { stdio: "ignore" });
  git(root, "init", "-q");
  execFileSync("git", ["-C", root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", nested, "embedded"], { stdio: "ignore" });
  fs.writeFileSync(path.join(root, "embedded", "nested.tmp"), "hidden");
  const selection = observeRepositorySelection(root);
  expect(selection.classify("embedded/nested.tmp")).toMatchObject({ visible: false, reason: "gitignore" });
  expect(selection.classify("embedded/present.ts")).toMatchObject({ visible: true, tracked: true });
  const nestedIndex = execFileSync("git", ["-C", path.join(root, "embedded"), "rev-parse", "--path-format=absolute", "--git-path", "index"])
    .toString("utf8").trim();
  expect(selection.indexPaths).toContain(nestedIndex);
});

it("ignores core.excludesFile, does not invent deleted tracked files, and does not follow directory symlinks", () => {
  const root = fixture();
  const global = fixture();
  fs.writeFileSync(path.join(global, "global-excludes"), "global-only.tmp\n");
  git(root, "init", "-q");
  git(root, "config", "core.excludesFile", path.join(global, "global-excludes"));
  fs.writeFileSync(path.join(root, ".gitignore"), "");
  fs.writeFileSync(path.join(root, "gone.ts"), "tracked");
  git(root, "add", "gone.ts");
  const outside = fixture();
  fs.writeFileSync(path.join(outside, "secret.ts"), "outside");
  fs.symlinkSync(outside, path.join(root, "linked"), "dir");
  fs.writeFileSync(path.join(root, "global-only.tmp"), "visible");
  const beforeDelete = observeRepositorySelection(root);
  fs.unlinkSync(path.join(root, "gone.ts"));
  const afterDelete = observeRepositorySelection(root);
  expect(afterDelete.classify("global-only.tmp")).toMatchObject({ visible: true, tracked: false });
  expect(afterDelete.summary.counts.files).toBe(beforeDelete.summary.counts.files - 1);
  expect(afterDelete.summary.counts.files).not.toBeGreaterThan(3);
  expect(afterDelete.ruleFiles).not.toContain(path.join(outside, ".gitignore"));
});

it("uses case-sensitive path matching in a filesystem-only root", () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, ".gitignore"), "Build/\n");
  const selection = observeRepositorySelection(root);
  expect(selection.status).toBe("filesystem");
  expect(selection.classify("Build/file.ts").visible).toBe(false);
  expect(selection.classify("build/file.ts").visible).toBe(true);
});

it("applies prospective rule overrides without changing the live selection", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.writeFileSync(path.join(root, ".gitignore"), "closed/\n*.tmp\n*.gen\n");
  fs.mkdirSync(path.join(root, "nested"));
  fs.writeFileSync(path.join(root, "nested", ".gitignore"), "*.log\n");
  fs.writeFileSync(path.join(root, "nested", "candidate.log"), "candidate");
  const live = observeRepositorySelection(root);
  const liveDigest = live.digest;
  expect(live.classify("keep.tmp")).toMatchObject({ visible: false, reason: "gitignore" });
  expect(live.classify("nested/candidate.log")).toMatchObject({ visible: false, reason: "gitignore" });

  const planned = observeRepositorySelection(root, { ruleOverrides: {
    ".gitignore": "closed/\n*.tmp\n*.gen\n!keep.tmp\n",
    "nested/.gitignore": null,
    "virtual/.gitignore": "*.gen\n!keep.gen\n",
    "closed/.gitignore": "!keep.tmp\n",
  } });
  expect(planned.classify("keep.tmp")).toMatchObject({ visible: true, reason: "reincluded" });
  expect(planned.classify("nested/candidate.log")).toMatchObject({ visible: true, reason: "visible" });
  expect(planned.classify("virtual/keep.gen")).toMatchObject({ visible: true, reason: "reincluded" });
  expect(planned.classify("closed/keep.tmp")).toMatchObject({ visible: false, reason: "gitignore" });
  expect(live.digest).toBe(liveDigest);
  expect(live.classify("keep.tmp")).toMatchObject({ visible: false, reason: "gitignore" });
  expect(live.classify("nested/candidate.log")).toMatchObject({ visible: false, reason: "gitignore" });
});

it("returns a conservative unavailable selection for a virtual repository root", () => {
  const parent = fixture();
  const missingRoot = path.join(parent, "not-created-yet");
  const selection = observeRepositorySelection(missingRoot);
  expect(selection.status).toBe("unavailable");
  expect(selection.classify("config.yaml")).toMatchObject({ visible: true, reason: "unavailable", tracked: null });
  expect(selection.summary.counts.files).toBe(0);
  expect(selection.limitations.some((message) => message.includes(missingRoot))).toBe(true);

  const disabled = observeRepositorySelection(missingRoot, { respectGitignore: false });
  expect(disabled.status).toBe("disabled");
  expect(disabled.classify("config.yaml")).toMatchObject({ visible: true, reason: "disabled" });
});

it("explains exact paths using only ancestor observations", () => {
  const root = fixture();
  git(root, "init", "-q");
  fs.writeFileSync(path.join(root, ".gitignore"), "*.gen\n");
  fs.mkdirSync(path.join(root, "nested"));
  fs.writeFileSync(path.join(root, "nested/.gitignore"), "!keep.gen\n");
  fs.writeFileSync(path.join(root, "nested/keep.gen"), "keep");
  const targets = ["nested/keep.gen", "nested/other.gen", "future.gen"];
  const complete = observeRepositorySelection(root);
  const readDirectory = vi.spyOn(fs, "readdirSync");
  try {
    const focused = observeRepositorySelection(root, { queryPaths: targets });
    for (const target of targets) expect(focused.classify(target)).toEqual(complete.classify(target));
    expect(focused.summary.scope).toBe("paths");
    expect(focused.classify("unqueried/file.ts").reason).toBe("unavailable");
    expect(readDirectory).not.toHaveBeenCalled();
  } finally { readDirectory.mockRestore(); }
});

it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)("retains conservative visibility when a rule cannot be read", () => {
  const root = fixture();
  git(root, "init", "-q");
  const rule = path.join(root, ".gitignore");
  fs.writeFileSync(rule, "hidden.ts\n");
  fs.writeFileSync(path.join(root, "hidden.ts"), "export {};");
  fs.chmodSync(rule, 0);
  try {
    const selection = observeRepositorySelection(root);
    expect(selection.status).toBe("unavailable");
    expect(selection.classify("hidden.ts")).toMatchObject({ visible: true, reason: "unavailable" });
    expect(selection.limitations.some((message) => message.includes(".gitignore"))).toBe(true);
  } finally { fs.chmodSync(rule, 0o600); }
});

it("keeps batch Git query cost stable for a large set of paths", () => {
  const root = fixture();
  git(root, "init", "-q");
  const files = Array.from({ length: 2048 }, (_, index) => `source-${index}.ts`);
  for (const file of files) fs.writeFileSync(path.join(root, file), "export {};");
  const selection = observeRepositorySelection(root);
  expect(selection.status).toBe("git");
  expect(selection.summary.counts.files).toBe(files.length);
  expect(selection.summary.counts.gitProcesses).toBe(5);
  expect(selection.classify(files.at(-1)!)).toMatchObject({ visible: true, tracked: false });
});
