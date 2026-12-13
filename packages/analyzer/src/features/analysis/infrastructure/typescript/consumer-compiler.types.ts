export interface CompilerTooling {
  typescript?: { projects?: readonly string[]; lintProject?: string | null };
  tools?: { typecheck?: { projects?: readonly string[]; enabled?: boolean }; output?: object };
}

export type CompilerConfig = CompilerTooling & { tooling?: CompilerTooling };

export interface ConsumerCompiler {
  version: string;
  manifest: string;
  wrapper: string;
  platformManifest: string;
  binary: string;
}
