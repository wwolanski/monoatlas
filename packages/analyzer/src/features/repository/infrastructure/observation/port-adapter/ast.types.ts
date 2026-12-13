import type ts from "typescript";

export interface SourceModule {
  file: string;
  sourceFile: ts.SourceFile;
  contents: string;
}
