import type { OperationCollectorFactory } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";

import type ts from "typescript";

export type Input = Parameters<OperationCollectorFactory>[0];

export interface Group {
  roots: Set<string>;
  project?: Input["projects"][number];
  key: string | null;
  context?: {
    cwd: string;
    config?: { tooling?: { alias?: string; rules?: Readonly<Record<string, unknown>> } };
    program: ts.Program;
    checker: ts.TypeChecker;
    source(file: string): ts.SourceFile | undefined;
    relative(file: string): string;
    resolve(specifier: string, containingFile: string, host?: string): string | null;
  };
}

export type SourceContext = NonNullable<Group["context"]> & {
  sourceFile: ts.SourceFile;
  location?: { workspaceId?: string; role?: string };
  testOnly: boolean;
};
