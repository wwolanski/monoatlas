export interface Manifest extends Record<string, unknown> {
  name?: string;
  version?: string;
  packageManager?: string;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  type?: string;
  main?: string;
  types?: string;
  typings?: string;
  module?: string;
  exports?: string | Record<string, unknown> | unknown[] | null;
  imports?: Record<string, unknown>;
  bin?: Record<string, string> | string;
}
