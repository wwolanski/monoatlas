export interface OxlintParserConfig {
  rules?: Record<string, unknown>;
  languageOptions?: {
    parser?: { name?: string; latestEcmaVersion?: number; meta?: { name?: string; latestEcmaVersion?: number } };
    parserOptions?: { project?: unknown; tsconfigRootDir?: unknown; projectService?: unknown; programs?: unknown };
  };
}

export interface ProjectRouteReason { code: string; kind: "capability" | "configuration"; message: string }
