import { Minimatch } from "minimatch";

const MAX_COMPILED_PATTERNS = 512;
const compiledPatterns = new Map<string, Minimatch>();

/** One browser-safe matcher for repository selectors and declared exclusions. */
export function matchesPathGlob(filename: string, pattern: string): boolean {
  let matcher = compiledPatterns.get(pattern);
  if (!matcher) {
    matcher = new Minimatch(pattern, { dot: true });
    if (compiledPatterns.size === MAX_COMPILED_PATTERNS) {
      const oldest = compiledPatterns.keys().next();
      if (!oldest.done) compiledPatterns.delete(oldest.value);
    }
    compiledPatterns.set(pattern, matcher);
  }
  return matcher.match(filename);
}
