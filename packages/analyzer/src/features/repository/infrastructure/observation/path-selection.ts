import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import ignore from "ignore";

import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { observeRepositorySelectionWith } from "#src/features/repository/application/observe-repository-selection.js";
import type { RepositorySelectionFacts } from "#src/features/repository/application/ports/out/types/observe-repository-selection-port.js";
import { isTechnicalSelectionBoundary, normalizeSelectionPath } from "#src/features/repository/domain/path-selection.js";
import type { PathSelectionRule, RepositorySelectionOptions, RepositorySelectionStatus } from "#src/features/repository/domain/path-selection.types.js";

type Matcher = ReturnType<typeof ignore>;
interface Rule extends PathSelectionRule { rebased: string }
interface GitContext {
  root: string;
  index: string;
  ignorecase: boolean;
  tracked: Set<string>;
  ancestors: Set<string>;
  visible: Set<string>;
  visibleAncestors: Set<string>;
}
interface DirectoryFacts {
  context: GitContext | null;
  base: string;
  matcher: Matcher;
  rules: readonly Rule[];
  blocked: boolean;
}
interface Observation {
  root: string;
  contexts: GitContext[];
  directories: Map<string, DirectoryFacts>;
  entries: Map<string, "directory" | "file" | "symlink">;
  rules: Map<string, string>;
  overrides: ReadonlyMap<string, string | null>;
  virtualDirectories: ReadonlyMap<string, ReadonlySet<string>>;
  limitations: Set<string>;
  gitProcesses: number;
}

const slash = (value: string) => value.split(path.sep).join("/");
const relative = (root: string, value: string) => slash(path.relative(root, value)) || ".";
const inside = (root: string, value: string) => value === root || value.startsWith(root + path.sep);
const literal = (value: string) => value.replace(/[\\*?\[\]#!]/g, "\\$&");
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

function git(root: string, args: string[]) {
  return spawnSync("git", ["--no-optional-locks", ...args], { cwd: root, encoding: "buffer", maxBuffer: 256 * 1024 * 1024, windowsHide: true });
}

function output(value: Buffer) {
  // Strip the delimiter, preserving whitespace that belongs to a filename.
  return value.toString("utf8").replace(/\r?\n$/, "");
}

function nulPaths(value: Buffer) {
  return value.toString("utf8").split("\0").filter(Boolean);
}

function parents(root: string, files: ReadonlySet<string>) {
  const result = new Set<string>();
  for (const file of files) {
    for (let directory = path.dirname(file); inside(root, directory); directory = path.dirname(directory)) {
      if (result.has(directory)) break;
      result.add(directory);
      if (directory === root) break;
    }
  }
  return result;
}

function markerAbove(root: string) {
  for (let directory = root;; directory = path.dirname(directory)) {
    if (fs.lstatSync(path.join(directory, ".git"), { throwIfNoEntry: false })) return true;
    if (directory === path.dirname(directory)) return false;
  }
}

function stamp(filename: string) {
  const stat = fs.lstatSync(filename, { bigint: true, throwIfNoEntry: false });
  return stat && [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String).join(":");
}

function readGit(observation: Observation, root: string, nested = false): GitContext | null {
  const query = (args: string[]) => {
    observation.gitProcesses++;
    return git(root, args);
  };
  try {
    const top = query(["rev-parse", "--show-toplevel"]);
    if (top.status !== 0) {
      if (nested || markerAbove(root)) throw new Error("Git metadata exists but its worktree could not be resolved");
      return null;
    }
    const gitRoot = path.resolve(output(top.stdout));
    if (!inside(gitRoot, root) || (nested && gitRoot !== root)) throw new Error("Unexpected Git worktree root");
    const indexResult = query(["rev-parse", "--path-format=absolute", "--git-path", "index"]);
    const caseResult = query(["config", "--bool", "--get", "core.ignorecase"]);
    if (indexResult.status !== 0 || ![0, 1].includes(caseResult.status ?? -1)) throw new Error("Git index or case policy could not be resolved");
    const index = path.resolve(root, output(indexResult.stdout));
    const before = stamp(index);
    const trackedResult = query(["ls-files", "--full-name", "--cached", "-z"]);
    const visibleResult = query(["ls-files", "--full-name", "--cached", "--others", "--exclude-per-directory=.gitignore", "-z"]);
    if (trackedResult.status !== 0 || visibleResult.status !== 0 || before !== stamp(index)) throw new Error("Git membership could not be read consistently");
    const paths = (value: Buffer) => new Set(nulPaths(value).map((file) => path.resolve(gitRoot, file))
      .filter((file) => inside(root, file) && !isTechnicalSelectionBoundary(relative(observation.root, file))));
    const tracked = paths(trackedResult.stdout);
    const visible = paths(visibleResult.stdout);
    const context: GitContext = { root: gitRoot, index, ignorecase: output(caseResult.stdout) === "true", tracked,
      ancestors: parents(root, tracked), visible, visibleAncestors: parents(root, visible) };
    observation.contexts.push(context);
    return context;
  } catch (error) {
    observation.limitations.add(`${relative(observation.root, root)}: ${String(error)}`);
    return null;
  }
}

function parseRules(text: string, filename: string, base: string): Rule[] {
  return text.split("\n").flatMap((raw, index) => {
    const pattern = raw.replace(/\r$/, "");
    if (!pattern || pattern.startsWith("#")) return [];
    const negative = pattern.startsWith("!");
    const body = negative ? pattern.slice(1) : pattern;
    if (!body) return [];
    if (base === ".") return [{ path: filename, line: index + 1, pattern, rebased: pattern }];
    const anchored = body.startsWith("/");
    const tail = anchored ? body.slice(1) : body;
    const hasSlash = tail.replace(/\/$/, "").includes("/");
    const rebased = `${negative ? "!" : ""}${literal(base)}/${anchored || hasSlash ? "" : "**/"}${tail}`;
    return [{ path: filename, line: index + 1, pattern, rebased }];
  });
}

function emptyFacts(base: string, context: GitContext | null): DirectoryFacts {
  return { base, context, matcher: ignore({ ignorecase: context?.ignorecase ?? false }), rules: [], blocked: false };
}

function readRules(observation: Observation, directory: string, facts: DirectoryFacts): DirectoryFacts {
  if (facts.blocked) return facts;
  const filename = path.join(directory, ".gitignore");
  try {
    let text = observation.overrides.get(filename);
    if (text === null) return facts;
    if (text === undefined) {
      const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
      if (!stat?.isFile()) return facts;
      const before = stamp(filename);
      text = fs.readFileSync(filename, "utf8");
      if (before !== stamp(filename)) throw new Error("Rule file changed while being read");
    }
    observation.rules.set(filename, text);
    const added = parseRules(text, filename, relative(facts.base, directory));
    if (!added.length) return facts;
    const matcher = ignore({ ignorecase: facts.context?.ignorecase ?? false }).add(facts.matcher);
    for (const [index, rule] of added.entries()) matcher.add({ pattern: rule.rebased, mark: String(facts.rules.length + index) });
    return { ...facts, matcher, rules: [...facts.rules, ...added] };
  } catch (error) {
    if (!missing(error)) observation.limitations.add(`${relative(observation.root, filename)}: ${String(error)}`);
    return facts;
  }
}

function match(facts: DirectoryFacts, filename: string, directory: boolean) {
  const name = relative(facts.base, filename);
  return name === "." ? { ignored: false, unignored: false } : facts.matcher.test(`${name}${directory ? "/" : ""}`);
}

function rootFacts(observation: Observation, context: GitContext | null) {
  const base = context?.root ?? observation.root;
  let facts = emptyFacts(base, context);
  const ancestors = relative(base, observation.root).split("/");
  let directory = base;
  for (const part of ancestors) {
    if (part === ".") break;
    facts = readRules(observation, directory, facts);
    directory = path.join(directory, part);
    if (match(facts, directory, true).ignored) facts = { ...facts, blocked: true };
  }
  return facts;
}

function directoryFacts(observation: Observation, directory: string, inherited: DirectoryFacts, virtual = false): DirectoryFacts {
  let facts = inherited;
  if (!virtual && directory !== observation.root && fs.lstatSync(path.join(directory, ".git"), { throwIfNoEntry: false })) {
    const context = readGit(observation, directory, true);
    facts = emptyFacts(directory, context);
  }
  facts = readRules(observation, directory, facts);
  observation.directories.set(directory, facts);
  return facts;
}

function observeDirectory(observation: Observation, directory: string, inherited: DirectoryFacts, virtual = false) {
  try {
    const facts = directoryFacts(observation, directory, inherited, virtual);
    const entries = virtual ? [] : fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const hypothetical = observation.overrides.size > 0;
    for (const entry of entries) {
      const filename = path.join(directory, entry.name);
      if (isTechnicalSelectionBoundary(relative(observation.root, filename))) continue;
      const isDirectory = entry.isDirectory();
      const result = match(facts, filename, isDirectory);
      const gitContext = facts.context;
      const tracked = gitContext?.tracked.has(filename) ?? false;
      const gitVisible = gitContext?.visible.has(filename) ?? false;
      if (isDirectory) {
        observation.entries.set(filename, "directory");
        if (!result.ignored || tracked || gitContext?.ancestors.has(filename) ||
            (!hypothetical && (gitVisible || gitContext?.visibleAncestors.has(filename)))) {
          observeDirectory(observation, filename, { ...facts, blocked: facts.blocked || result.ignored });
        }
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        observation.entries.set(filename, entry.isSymbolicLink() ? "symlink" : "file");
        if (!hypothetical && gitContext && !tracked && gitVisible === result.ignored) {
          observation.limitations.add(`Git and the repository matcher disagree about ${relative(observation.root, filename)}.`);
        }
      }
    }
    for (const child of observation.virtualDirectories.get(directory) ?? []) {
      if (!observation.entries.has(child) && !match(facts, child, true).ignored) {
        observation.entries.set(child, "directory");
        observeDirectory(observation, child, facts, true);
      }
    }
  } catch (error) {
    observation.limitations.add(`${relative(observation.root, directory)}: ${String(error)}`);
  }
}

/** An explicit inspection needs the effective rules along its path, without
 * enumerating source trees or touching the contents of source files. */
function observeQueriedPaths(observation: Observation, inherited: DirectoryFacts, queries: readonly string[]) {
  const root = observation.root;
  const initial = directoryFacts(observation, root, inherited);
  const queried = new Set([root]);
  for (const query of queries) {
    const normalized = normalizeSelectionPath(slash(query));
    const target = path.resolve(root, normalized);
    if (!inside(root, target)) throw new TypeError("Repository selection path is outside the root");
    queried.add(target);
    if (normalized === "." || isTechnicalSelectionBoundary(normalized)) continue;
    let parent = root;
    let facts = initial;
    try {
      for (const part of normalized.split("/")) {
        const filename = path.join(parent, part);
        queried.add(filename);
        const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
        const virtual = !stat && (observation.virtualDirectories.get(parent)?.has(filename) ?? false);
        if (!stat && !virtual) break;
        const directory = virtual || stat?.isDirectory() === true;
        const result = match(facts, filename, directory);
        const context = facts.context;
        const tracked = context?.tracked.has(filename) ?? false;
        if (!directory) {
          observation.entries.set(filename, stat?.isSymbolicLink() ? "symlink" : "file");
          if (filename === target && observation.overrides.size === 0 && context && !tracked && context.visible.has(filename) === result.ignored) {
            observation.limitations.add(`Git and the repository matcher disagree about ${normalized}.`);
          }
          break;
        }
        observation.entries.set(filename, "directory");
        if (result.ignored && !tracked && !context?.ancestors.has(filename) && !context?.visibleAncestors.has(filename)) break;
        facts = observation.directories.get(filename) ?? directoryFacts(observation, filename, { ...facts, blocked: facts.blocked || result.ignored }, virtual);
        parent = filename;
      }
    } catch (error) {
      observation.limitations.add(`${normalized}: ${String(error)}`);
    }
  }
  return queried;
}

function factsFor(observation: Observation, filename: string): DirectoryFacts {
  // An excluded or proposed path has no observed directory of its own. Its
  // nearest observed ancestor still supplies the applicable Git rules.
  let directory = filename === observation.root ? filename : path.dirname(filename);
  while (!observation.directories.has(directory) && directory !== observation.root) directory = path.dirname(directory);
  return observation.directories.get(directory) ?? emptyFacts(observation.root, null);
}

function lastNegation(facts: DirectoryFacts, name: string) {
  const ancestors = name.replace(/\/$/, "").split("/");
  ancestors.pop();
  const reopen = ancestors.map((_, index) => `!/${literal(ancestors.slice(0, index + 1).join("/"))}/`);
  for (const rule of [...facts.rules].reverse()) {
    if (!rule.rebased.startsWith("!")) continue;
    const single = ignore({ ignorecase: facts.context?.ignorecase ?? false }).add(rule.rebased.slice(1)).add(reopen);
    if (single.ignores(name)) return rule;
  }
  return undefined;
}

function provenance(facts: DirectoryFacts, filename: string, directory: boolean) {
  const result = match(facts, filename, directory);
  if (result.ignored) return { ignored: true, rule: result.rule?.mark === undefined ? undefined : facts.rules[Number(result.rule.mark)] };
  for (let cursor = filename, isDirectory = directory; cursor !== facts.base; cursor = path.dirname(cursor), isDirectory = true) {
    const name = `${relative(facts.base, cursor)}${isDirectory ? "/" : ""}`;
    if (facts.matcher.test(name).unignored) return { ignored: false, rule: lastNegation(facts, name), reincluded: true };
  }
  return { ignored: false };
}

function configuredIgnore(filename: string, patterns: readonly string[]) {
  for (let cursor = filename; cursor !== "."; cursor = path.posix.dirname(cursor)) {
    if (patterns.some((pattern) => matchesPathGlob(cursor, pattern) || matchesPathGlob(`${cursor}/__monoatlas_ignore_probe__`, pattern))) return true;
  }
  return false;
}

/** A generation captures Git membership and applicable rule files in bulk.
 * Classification, including proposed paths, uses only those captured facts. */
export function observeRepositorySelectionFacts(root: string, options: RepositorySelectionOptions = {}): RepositorySelectionFacts {
  let physical: string;
  let rootExists = true;
  try {
    physical = fs.realpathSync(root);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    physical = path.resolve(root);
    rootExists = false;
  }
  const overrides = new Map<string, string | null>();
  const virtualDirectories = new Map<string, Set<string>>();
  for (const [file, text] of Object.entries(options.ruleOverrides ?? {})) {
    const filename = path.resolve(physical, normalizeSelectionPath(slash(file)));
    if (!inside(physical, filename) || path.basename(filename) !== ".gitignore") throw new TypeError("Expected a repository-relative .gitignore override");
    overrides.set(filename, text);
    for (let child = path.dirname(filename); child !== physical; child = path.dirname(child)) {
      const parent = path.dirname(child);
      const children = virtualDirectories.get(parent) ?? new Set<string>();
      children.add(child);
      virtualDirectories.set(parent, children);
    }
  }
  const observation: Observation = { root: physical, contexts: [], directories: new Map(), entries: new Map(), rules: new Map(),
    limitations: new Set(), overrides, virtualDirectories, gitProcesses: 0 };
  const disabled = options.respectGitignore === false;
  let queried: ReadonlySet<string> | undefined;
  if (!disabled && rootExists) {
    const context = readGit(observation, physical);
    const initial = rootFacts(observation, context);
    if (options.queryPaths) queried = observeQueriedPaths(observation, initial, options.queryPaths);
    else observeDirectory(observation, physical, initial);
  } else if (!disabled) {
    observation.limitations.add(`Repository root does not exist or is not a directory: ${physical}`);
  }
  const status: RepositorySelectionStatus = disabled ? "disabled" : observation.limitations.size ? "unavailable" : observation.contexts.length ? "git" : "filesystem";
  const reincluded = new Set(status === "unavailable" ? [] : [...observation.entries].filter(([filename, kind]) =>
    match(factsFor(observation, filename), filename, kind === "directory").unignored).map(([filename]) => filename));
  const reincludedAncestors = parents(physical, reincluded);
  function normalize(relativePath: string) {
    const file = normalizeSelectionPath(slash(relativePath));
    const filename = path.resolve(physical, file);
    if (!inside(physical, filename)) throw new TypeError("Repository selection path is outside the root");
    return file;
  }
  function lookup(relativePath: string, isDirectory?: boolean) {
    const file = normalize(relativePath);
    const filename = path.resolve(physical, file);
    const directory = isDirectory ?? observation.entries.get(filename) === "directory";
    const facts = factsFor(observation, filename);
    const context = facts.context;
    const trackedExact = status === "git" && (context?.tracked.has(filename) ?? false);
    const tracked = status === "git" && context ? trackedExact || directory && context.ancestors.has(filename) : null;
    const observed = !queried || queried.has(filename);
    const matched = disabled || status === "unavailable" || !observed || isTechnicalSelectionBoundary(file)
      ? { ignored: false } : provenance(facts, filename, directory);
    return { path: file, directory, tracked, trackedExact, observed, traversed: observation.directories.has(filename),
      reincludedBelow: directory && reincludedAncestors.has(filename), ignored: matched.ignored, reincluded: matched.reincluded,
      ...(matched.rule ? { rule: { path: matched.rule.path, line: matched.rule.line, pattern: matched.rule.pattern } } : {}) };
  }
  const ruleFiles = [...observation.rules.keys()].sort();
  const indexPaths = [...new Set(observation.contexts.map(({ index }) => index))].sort();
  const trackedPaths = [...new Set(observation.contexts.flatMap(({ tracked }) => [...tracked].map((file) => relative(physical, file))))].sort();
  const limitations = [...observation.limitations].sort();
  const scope = options.queryPaths ? "paths" as const : "repository" as const;
  const hash = digest({ version: 1, status, scope,
    contexts: observation.contexts.map(({ root: worktree, index, ignorecase, tracked }) => ({ root: relative(physical, worktree), index: relative(physical, index), ignorecase,
      tracked: [...tracked].map((file) => relative(physical, file)).sort() })),
    rules: ruleFiles.map((file) => [relative(physical, file), observation.rules.get(file)]), limitations });
  const counts = { files: 0, directories: 0, excludedFiles: 0, excludedDirectories: 0,
    gitProcesses: observation.gitProcesses, visitedDirectories: observation.directories.size };
  const membership: [string, string][] = [];
  for (const [filename, kind] of observation.entries) {
    const facts = factsFor(observation, filename);
    const directory = kind === "directory";
    if (status === "unavailable" || facts.context?.tracked.has(filename) || !match(facts, filename, directory).ignored) {
      membership.push([relative(physical, filename), kind]);
      if (directory) counts.directories++;
      else counts.files++;
    } else if (directory) counts.excludedDirectories++;
    else counts.excludedFiles++;
  }
  const summary = { status, scope, digest: hash, membershipDigest: digest(membership), ruleFiles, indexPaths, limitations, counts };
  return { summary, trackedPaths, lookup, normalize, configuredIgnore };
}

/** Within the repository infrastructure, apply the same application policy to the captured facts. */
export const observeRepositorySelection = observeRepositorySelectionWith.bind(undefined, observeRepositorySelectionFacts);
