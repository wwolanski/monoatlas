import { Minimatch } from "minimatch";

const MAX_COMPILED_PATTERNS = 512;
// Compiled strings are input-independent; no paths, filesystem facts or rule
// results survive a run. Bound retention for long-lived API/browser processes.
const compiledPatterns = new Map();

/** Match repository paths, including dotfiles, without recompiling each glob. */
export function matchesPathGlob(filename, pattern) {
  let matcher = compiledPatterns.get(pattern);
  if (!matcher) {
    matcher = new Minimatch(pattern, { dot: true });
    if (compiledPatterns.size === MAX_COMPILED_PATTERNS) {
      compiledPatterns.delete(compiledPatterns.keys().next().value);
    }
    compiledPatterns.set(pattern, matcher);
  }
  return matcher.match(filename);
}
