import type { ConsumerCompiler } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.types.js";

export type CompilerRuntime = Pick<ConsumerCompiler, "binary" | "version"> & Partial<ConsumerCompiler>;
