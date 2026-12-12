import { Minimatch } from "minimatch";

const MAX_COMPILED_PATTERNS = 512;
const compiledPatterns = new Map();

/** One browser-safe matcher for repository selectors and declared exclusions. */
export function matchesPathGlob(filename, pattern) {
  let matcher = compiledPatterns.get(pattern);
  if (!matcher) {
    matcher = new Minimatch(pattern, { dot: true });
    if (compiledPatterns.size === MAX_COMPILED_PATTERNS) compiledPatterns.delete(compiledPatterns.keys().next().value);
    compiledPatterns.set(pattern, matcher);
  }
  return matcher.match(filename);
}
